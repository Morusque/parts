
import {
  initialize,
  type ActivationContext,
  type Handle,
  MidiClip,
  MidiTrack,
  type NoteDescription,
} from "@ableton-extensions/sdk";

// Unique command ID. The prefix is just a namespace; it does not need to match manifest.json.
const commandId = "parts.split";

type PartsOptions = {
  splitMode: string;
  hysteresis: number;
};

type SplitMode =
  | "top-to-bottom"
  | "bottom-to-top"
  | "closest-pitch-top"
  | "closest-pitch-bottom"
  | "closest-velocity";

type LayeredNote = NoteDescription & {
  layer: number;
};

const defaultOptions: PartsOptions = {
  splitMode: "top-to-bottom",
  hysteresis: 0,
};

const clipColors = [
  0xff1f3d,
  0xff8a00,
  0xffe000,
  0x00c853,
  0x00b8d4,
  0x2962ff,
  0xaa00ff,
  0xff00a8,
  0x8bc34a,
  0x795548,
  0x607d8b,
  0xffffff,
];

export function activate(activation: ActivationContext) {
  // Called once when Live loads the extension. This creates the SDK API object.
  const api = initialize(activation, "1.0.0");

  api.commands.registerCommand(commandId, async (arg: unknown) => {
    // The MidiClip context menu passes a Handle for the clip that was right-clicked.
    const clip = api.getObjectFromHandle(arg as Handle, MidiClip);
    const notes = clip.notes;

    console.log(`Parts: "${clip.name}" contains ${notes.length} MIDI notes.`);
    console.log(notes);

    const options = await showPartsDialog(api.ui, defaultOptions);
    if (!options) {
      console.log("Parts: cancelled.");
      return;
    }

    console.log("Parts options:", options);

    const sourceTrack = clip.parent;
    if (!(sourceTrack instanceof MidiTrack)) {
      throw new Error("Parts: the selected MIDI clip is not on a MIDI track.");
    }

    const layeredNotes = splitNotesIntoLayers(notes, {
      splitMode: options.splitMode as SplitMode,
      hysteresis: options.hysteresis,
    });
    const layers = groupNotesByLayer(layeredNotes);
    const sortedLayers = sortLayersByAveragePitch(layers);

    console.log(`Parts: split "${clip.name}" into ${sortedLayers.length} parts.`);

    let trackToDuplicate: MidiTrack<"1.0.0"> = sourceTrack;

    for (let layerIndex = 0; layerIndex < sortedLayers.length; layerIndex++) {
      const layerNumber = layerIndex + 1;
      const color = clipColors[layerIndex % clipColors.length];
      const newTrack = await api.application.song.duplicateTrack(trackToDuplicate);

      if (!(newTrack instanceof MidiTrack)) {
        throw new Error("Parts: duplicated track is not a MIDI track.");
      }

      trackToDuplicate = newTrack;
      await clearTrackClips(newTrack);
      newTrack.name = `${sourceTrack.name} ${String(layerNumber).padStart(2, "0")}`;

      const newClip = await newTrack.createMidiClip(clip.startTime, clip.duration);
      newClip.name = `${clip.name} ${String(layerNumber).padStart(2, "0")}`;
      newClip.color = color;
      newClip.muted = clip.muted;
      newClip.looping = clip.looping;
      newClip.notes = sortedLayers[layerIndex].notes.map(({ layer: _layer, ...note }) => ({
        ...note,
      }));
    }

    console.log(
      `Parts: created ${sortedLayers.length} part tracks from "${clip.name}".`,
    );
  });

  // Add one menu action for MIDI clips.
  api.ui.registerContextMenuAction("MidiClip", "Parts: Split clip", commandId);
}

function splitNotesIntoLayers(
  notes: NoteDescription[],
  options: { splitMode: SplitMode; hysteresis: number },
) {
  const remaining = notes
    .map((note) => ({ ...note, layer: -1 }))
    .sort((a, b) => a.startTime - b.startTime);

  const processedNotes: LayeredNote[] = [];
  let layer = 0;
  let lastSelectedNote: LayeredNote | null = null;

  while (remaining.length > 0) {
    let endOfPreviousNote = -1;

    for (let i = 0; i < remaining.length; i++) {
      const currentTick = remaining[i].startTime;
      const previousNoteTick = endOfPreviousNote + options.hysteresis;
      const selectedNote = findNoteAtTick(
        remaining,
        currentTick,
        previousNoteTick,
        options.splitMode,
        lastSelectedNote,
      );

      if (selectedNote) {
        selectedNote.layer = layer;
        endOfPreviousNote = selectedNote.startTime + selectedNote.duration;
        lastSelectedNote = selectedNote;
        processedNotes.push(selectedNote);
        remaining.splice(remaining.indexOf(selectedNote), 1);
        i--;
      }
    }

    layer++;
  }

  return processedNotes;
}

function findNoteAtTick(
  notes: LayeredNote[],
  currentTick: number,
  previousNoteTick: number,
  splitMode: SplitMode,
  lastNote: LayeredNote | null,
) {
  if (splitMode === "top-to-bottom") {
    return findHighestNoteAtTick(notes, currentTick, previousNoteTick);
  }

  if (splitMode === "bottom-to-top") {
    return findLowestNoteAtTick(notes, currentTick, previousNoteTick);
  }

  if (splitMode === "closest-pitch-top") {
    return findClosestPitchNoteAtTick(notes, currentTick, previousNoteTick, lastNote, 1);
  }

  if (splitMode === "closest-pitch-bottom") {
    return findClosestPitchNoteAtTick(notes, currentTick, previousNoteTick, lastNote, -1);
  }

  return findClosestVelocityNoteAtTick(notes, currentTick, previousNoteTick, lastNote);
}

function findLowestNoteAtTick(
  notes: LayeredNote[],
  currentTick: number,
  previousNoteTick: number,
) {
  let lowestNote: LayeredNote | null = null;

  for (const note of notes) {
    const stopTick = note.startTime + note.duration;

    if (
      note.startTime <= currentTick &&
      stopTick > currentTick &&
      note.startTime >= previousNoteTick &&
      (!lowestNote || note.pitch < lowestNote.pitch)
    ) {
      lowestNote = note;
    }
  }

  return lowestNote;
}

function findHighestNoteAtTick(
  notes: LayeredNote[],
  currentTick: number,
  previousNoteTick: number,
) {
  let highestNote: LayeredNote | null = null;

  for (const note of notes) {
    const stopTick = note.startTime + note.duration;

    if (
      note.startTime <= currentTick &&
      stopTick > currentTick &&
      note.startTime >= previousNoteTick &&
      (!highestNote || note.pitch > highestNote.pitch)
    ) {
      highestNote = note;
    }
  }

  return highestNote;
}

function findClosestPitchNoteAtTick(
  notes: LayeredNote[],
  currentTick: number,
  previousNoteTick: number,
  lastNote: LayeredNote | null,
  firstNoteSelection: 1 | -1,
) {
  let closestNote: LayeredNote | null = null;
  let minPitchDistance = Infinity;

  for (const note of notes) {
    const stopTick = note.startTime + note.duration;

    if (
      note.startTime <= currentTick &&
      stopTick > currentTick &&
      note.startTime >= previousNoteTick
    ) {
      if (!lastNote) {
        if (
          !closestNote ||
          (firstNoteSelection === 1 &&
            (note.pitch > closestNote.pitch ||
              (note.pitch === closestNote.pitch && note.startTime < closestNote.startTime))) ||
          (firstNoteSelection === -1 &&
            (note.pitch < closestNote.pitch ||
              (note.pitch === closestNote.pitch && note.startTime < closestNote.startTime)))
        ) {
          closestNote = note;
        }
      } else {
        const pitchDistance = Math.abs(note.pitch - lastNote.pitch);

        if (pitchDistance < minPitchDistance) {
          minPitchDistance = pitchDistance;
          closestNote = note;
        }
      }
    }
  }

  return closestNote;
}

function findClosestVelocityNoteAtTick(
  notes: LayeredNote[],
  currentTick: number,
  previousNoteTick: number,
  lastNote: LayeredNote | null,
) {
  let closestNote: LayeredNote | null = null;
  let minVelocityDistance = Infinity;

  for (const note of notes) {
    const stopTick = note.startTime + note.duration;

    if (
      note.startTime <= currentTick &&
      stopTick > currentTick &&
      note.startTime >= previousNoteTick
    ) {
      const velocityDistance = lastNote
        ? Math.abs((note.velocity ?? 100) - (lastNote.velocity ?? 100))
        : 0;

      if (velocityDistance < minVelocityDistance) {
        minVelocityDistance = velocityDistance;
        closestNote = note;
      }
    }
  }

  return closestNote;
}

function groupNotesByLayer(notes: LayeredNote[]) {
  const layers: LayeredNote[][] = [];

  for (const note of notes) {
    layers[note.layer] ??= [];
    layers[note.layer].push(note);
  }

  return layers;
}

function sortLayersByAveragePitch(layers: LayeredNote[][]) {
  return layers
    .map((notes, originalIndex) => ({
      notes,
      originalIndex,
      averagePitch:
        notes.reduce((total, note) => total + note.pitch, 0) / Math.max(notes.length, 1),
    }))
    .sort((a, b) => {
      if (b.averagePitch !== a.averagePitch) {
        return b.averagePitch - a.averagePitch;
      }

      return a.originalIndex - b.originalIndex;
    });
}

async function clearTrackClips(track: MidiTrack<"1.0.0">) {
  for (const clip of [...track.arrangementClips]) {
    await track.deleteClip(clip);
  }

  for (const slot of track.clipSlots) {
    if (slot.clip) {
      await slot.deleteClip();
    }
  }
}

async function showPartsDialog(
  ui: ReturnType<typeof initialize>["ui"],
  options: PartsOptions,
): Promise<PartsOptions | null> {
  const result = await ui.showModalDialog(createDialogUrl(options), 360, 330);
  const parsed = JSON.parse(result) as PartsOptions & { cancelled?: boolean };

  if (parsed.cancelled) {
    return null;
  }

  return {
    splitMode: String(parsed.splitMode),
    hysteresis: Number(parsed.hysteresis),
  };
}

function createDialogUrl(options: PartsOptions) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(createDialogHtml(options))}`;
}

function createDialogHtml(options: PartsOptions) {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body {
      box-sizing: border-box;
      margin: 0;
      padding: 18px;
      font-family: Arial, sans-serif;
      font-size: 13px;
      background: #2f2f2f;
      color: #f2f2f2;
    }

    h1 {
      margin: 0 0 16px;
      font-size: 18px;
      font-weight: 600;
    }

    label {
      display: block;
      margin: 12px 0 5px;
      color: #d8d8d8;
    }

    select,
    input {
      box-sizing: border-box;
      width: 100%;
      padding: 7px;
      border: 1px solid #5d5d5d;
      border-radius: 4px;
      background: #1f1f1f;
      color: #ffffff;
    }

    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 18px;
    }

    button {
      padding: 7px 12px;
      border: 1px solid #6a6a6a;
      border-radius: 4px;
      background: #444;
      color: #fff;
      cursor: pointer;
    }

    button.primary {
      border-color: #70a4ff;
      background: #1d63d8;
    }
  </style>
</head>
<body>
  <h1>Parts</h1>

  <label for="splitMode">Sorting method</label>
  <select id="splitMode">
    <option value="top-to-bottom">Top to bottom</option>
    <option value="bottom-to-top">Bottom to top</option>
    <option value="closest-pitch-top">Closest pitch, top first</option>
    <option value="closest-pitch-bottom">Closest pitch, bottom first</option>
    <option value="closest-velocity">Closest velocity</option>
  </select>

  <label for="hysteresis">Hysteresis, in beats</label>
  <input id="hysteresis" type="number" step="0.01" value="${options.hysteresis}" />

  <div class="actions">
    <button id="cancel" type="button">Cancel</button>
    <button id="apply" class="primary" type="button">Apply</button>
  </div>

  <script>
    const defaults = ${JSON.stringify(options)};

    splitMode.value = defaults.splitMode;

    function send(value) {
      const message = { method: "close_and_send", params: [JSON.stringify(value)] };

      if (window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage(message);
      } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.live) {
        window.webkit.messageHandlers.live.postMessage(message);
      }
    }

    cancel.addEventListener("click", () => {
      send({ cancelled: true });
    });

    apply.addEventListener("click", () => {
      send({
        splitMode: splitMode.value,
        hysteresis: Number(hysteresis.value)
      });
    });
  </script>
</body>
</html>`;
}
