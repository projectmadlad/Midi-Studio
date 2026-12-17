# MIDI Studio

Visualize, play, and edit `.mid` and `.midi` files directly inside **VS Code** and **Cursor** — zero external dependencies, 100% offline.

## Features

- **Custom Editor for `.mid` / `.midi`**: Click any MIDI file in the Explorer to open it in MIDI Studio automatically.
- **Built-in Multi-Timbral Web Audio Synth**: Instant offline playback across all 128 General MIDI programs (piano, electric piano, organs, guitars, bass, strings, brass, woodwinds, synth leads/pads) plus a dedicated **Channel 10 Drum Kit** synthesizer, studio room reverb, dynamics compressor, and live peak meter.
- **Interactive Piano Roll & Velocity Editor**:
  - Zoom (`Ctrl+Wheel`), pan (`Wheel` / `Shift+Wheel` / middle-click drag), playhead scrubbing, and A-B loop region (drag the top band of the ruler or press `L`).
  - **Select / Move / Resize** (`V`) and **Draw** (`B`) tools, multi-select marquee, grid snap (`1/4`, `1/8`, `1/16`, `1/32`, `Off`), double-click to add/remove notes, and velocity stem painting.
  - Real-time glowing piano keys (or GM drum pad labels when editing a drum track) with click-to-audition.
- **Track Inspector**: Add/delete melodic or drum tracks, rename tracks, switch General MIDI instruments, mute/solo, and adjust per-track volume.
- **Native Save & Undo/Redo**: Uses VS Code's `CustomEditorProvider` so `Ctrl+S` / `Cmd+S`, `Ctrl+Z`, `Ctrl+Shift+Z`, Save As, Revert, and hot-exit backups all work natively.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Play / Pause |
| `Enter` / `Home` | Stop & rewind |
| `L` | Toggle loop region |
| `V` / `B` | Switch between Select and Draw tools |
| `Double-click` | Add note (empty grid) or delete note |
| `Delete` / `Backspace` | Delete selected notes |
| `↑` / `↓` (`+ Shift`) | Transpose selected notes by semitone (or octave) |
| `Ctrl+D` / `Cmd+D` | Duplicate selected notes |
| `Ctrl+A` / `Cmd+A` | Select all notes in active track |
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
npm run build
npm run package
code --install-extension midi-studio-0.1.0.vsix
# or for Cursor:
cursor --install-extension midi-studio-0.1.0.vsix
```
