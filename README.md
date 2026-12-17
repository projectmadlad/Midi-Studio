# MIDI Studio

Visualize, play, edit, and render `.mid` and `.midi` files directly inside **VS Code** and **Cursor** — zero external dependencies, 100% offline.

## Features

- **Custom Editor for `.mid` / `.midi`**: Click any MIDI file in the Explorer to open it in MIDI Studio automatically, or create one via `MIDI Studio: Create New MIDI File`.
- **Built-in Multi-Timbral Web Audio Synth**: Instant offline playback across all 128 General MIDI programs plus a dedicated **Channel 10 Drum Kit** synthesizer, studio room reverb, dynamics compressor, 12-segment LED peak meter, **Metronome** click track (`M`), and **Global Transpose** (`-12` to `+12` semitones).
- **Sustain (CC64) & Pitch Bend Playback + Editing**: Sustain pedal holds and ±2 semitone pitch-bend curves are synthesized live during playback and editable directly in the switchable bottom controller lane (**Velocity** | **Sustain (CC64)** | **Pitch Bend**).
- **Interactive Piano Roll & Song Overview Minimap**:
  - Full-song overview minimap with draggable viewport lens, alternating bar shading, active pitch-row highlight, and real-time glowing piano keys (or GM drum pad labels on drum tracks).
  - **Select / Move / Resize** (`V`), **Draw** (`B`), marquee multi-select, **Copy / Paste** (`Ctrl+C` / `Ctrl+V`), **Duplicate** (`Ctrl+D`), **Quantize** (`Q`), transpose (`↑`/`↓`), grid snap (`1/4`–`1/32`/Off), and A-B looping (`L`).
- **Offline Export to `.wav`**: Render your MIDI arrangement (including track mix, sustain, pitch bend, speed, and transpose) directly to a 16-bit stereo `.wav` file via `OfflineAudioContext`.
- **MIDI Event & Metadata Inspector (`I`)**: Collapsible drawer displaying song metadata (length, tempo, meter, key) and a filterable event list (`All`, `Notes`, `CC`, `Bend`, `Meta`) with click-to-jump navigation.
- **Native Save, Undo/Redo & Light/Dark Themes**: Uses VS Code's `CustomEditorProvider` for native `Ctrl+S` / `Ctrl+Z` / `Ctrl+Shift+Z` / Save As / Revert / Hot Exit, and adapts cleanly to both Dark and Light VS Code / Cursor themes.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Play / Pause |
| `Enter` / `Home` | Stop & rewind |
| `L` | Toggle loop region |
| `M` | Toggle metronome click |
| `V` / `B` | Switch between Select and Draw tools |
| `Double-click` | Add note (empty grid) or delete note |
| `Delete` / `Backspace` | Delete selected notes |
| `Q` | Quantize selected notes (or active track) to grid |
| `Ctrl+C` / `Ctrl+V` | Copy / Paste notes at playhead |
| `Ctrl+D` / `Cmd+D` | Duplicate selected notes |
| `Ctrl+A` / `Cmd+A` | Select all notes in active track |
| `↑` / `↓` (`+ Shift`) | Transpose selected notes by semitone (or octave) |
| `I` | Toggle MIDI Event Inspector |
| `F` | Fit song to view |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+S` / `Cmd+S` | Save `.mid` file |

## Running & Installing

### Run in Extension Development Host
1. Open this folder in VS Code or Cursor.
2. Run `npm install && npm run build`.
3. Press `F5` — it opens the `samples/` folder with `midnight-groove.mid` and `prelude-in-c.mid` ready to play and edit.

### Package & Install `.vsix` in VS Code or Cursor
```bash
npm run package
code --install-extension midi-studio-0.1.0.vsix
# or for Cursor:
cursor --install-extension midi-studio-0.1.0.vsix
```
