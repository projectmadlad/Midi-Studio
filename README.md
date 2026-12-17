<p align="center">
  <img src="https://raw.githubusercontent.com/projectmadlad/Midi-Studio/main/icon.png" width="96" height="96" alt="MIDI Studio icon" />
</p>

<h1 align="center">MIDI Studio</h1>

<p align="center">
  Visualize, play, edit, trim, and export <code>.mid</code> and <code>.midi</code> files directly inside <strong>VS Code</strong> and <strong>Cursor</strong>.<br />
  Zero external dependencies. 100% offline Web Audio synthesis. Native workbench theming.
</p>

<p align="center">
  <a href="https://github.com/projectmadlad/Midi-Studio/releases"><img src="https://img.shields.io/badge/version-0.1.0-18181b?style=flat-square" alt="Version 0.1.0" /></a>
  <a href="https://github.com/projectmadlad/Midi-Studio/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-18181b?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.85%2B-18181b?style=flat-square" alt="VS Code 1.85+" />
  <img src="https://img.shields.io/badge/Cursor-compatible-18181b?style=flat-square" alt="Cursor compatible" />
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/projectmadlad/Midi-Studio/main/assets/screenshot-dark.png" alt="MIDI Studio dark theme with piano roll, track list, velocity lane, and MIDI inspector" />
</p>

---

## Features

- **Automatic Custom Editor:** Click any `.mid` or `.midi` file in the Explorer to open it directly in MIDI Studio, or run **MIDI Studio: Create New MIDI File** from the Command Palette.
- **Offline Multi-Timbral Synthesizer:** Plays all 128 General MIDI programs (piano, electric piano, organ, guitar, bass, strings, brass, reeds, pipes, synth leads/pads, chromatic percussion) plus a dedicated **Channel 10 Drum Kit** synthesizer, routed through a procedural room reverb, dynamics compressor, and live peak meter.
- **Piano Roll & Overview Minimap:** Navigate long arrangements with a draggable overview minimap, alternating bar shading, active pitch-row highlighting, and clickable piano keys (or GM drum pad labels when editing Channel 10).
- **Direct MIDI Editing:** Move, resize, draw, delete, marquee-select, copy/paste, duplicate, transpose, and quantize notes to `1/4`, `1/8`, `1/16`, `1/32`, or free timing.
- **Sustain (CC64) & Pitch Bend:** Edit **Velocity**, **Sustain (CC64)**, and **Pitch Bend (±2 semitones)** in the switchable bottom lane. Sustain holds and pitch-bend curves are synthesized live during playback and preserved on save.
- **Trim to Range:** Drag the top edge of the ruler to highlight a range, click **Trim** to crop notes and automation cleanly to Bar 1, and press **Save** (`Ctrl+S`).
- **Transport Controls:** Variable playback speed (`0.5×`–`2.0×`), editable tempo (BPM), A-B looping, toggleable metronome click, and real-time global transpose (`-12` to `+12` semitones, melodic tracks only).
- **Offline WAV Export:** Render the arrangement (respecting track mute/solo/volume, sustain, pitch bend, speed, and transpose) directly into a 16-bit stereo PCM `.wav` file using `OfflineAudioContext`.
- **MIDI Event Inspector:** Open the collapsible inspector drawer (`I`) to view song metadata (length, tempo, time signature, key) and filter sorted MIDI events (`All`, `Notes`, `CC`, `Bend`, `Meta`). Click any event to jump the playhead straight to that position.
- **Native Editor Integration:** Supports `Ctrl+S` / `Cmd+S`, Save As, Revert, Hot Exit backup, `Ctrl+Z` / `Ctrl+Shift+Z` undo/redo, and adapts automatically to your active VS Code or Cursor Dark and Light theme.

<details>
<summary>Light theme screenshot</summary>
<br />
<img src="https://raw.githubusercontent.com/projectmadlad/Midi-Studio/main/assets/screenshot-light.png" alt="MIDI Studio light theme" />
</details>

---

## Installation

### VS Code Marketplace
Search for **MIDI Studio** (`projectmadlad.midi-studio`) in the Extensions view, or run:
```bash
code --install-extension projectmadlad.midi-studio
```

### Cursor / Open VSX (Windsurf, VSCodium)
Search for **MIDI Studio** (`projectmadlad.midi-studio`) in the Extensions view, or run:
```bash
cursor --install-extension projectmadlad.midi-studio
```

### From a Local `.vsix` Release
Download `midi-studio-0.1.0.vsix` from [GitHub Releases](https://github.com/projectmadlad/Midi-Studio/releases) and install via CLI:
```bash
code --install-extension midi-studio-0.1.0.vsix
# or
cursor --install-extension midi-studio-0.1.0.vsix
```

---

## Usage

1. **Open a MIDI file:** Click any `.mid` or `.midi` file in the Explorer (or right-click → **Open in MIDI Studio**).
2. **Create a new MIDI file:** Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **MIDI Studio: Create New MIDI File**.
3. **Edit notes & controllers:**
   - Double-click an empty grid cell to insert a note; double-click an existing note to delete it.
   - Switch to the **Draw** tool (`B`) to click-and-drag notes directly.
   - Drag the right edge of any note to resize it. Hold `Alt` while dragging to bypass grid snap.
   - Switch the bottom lane tabs between **Velocity**, **Sustain**, and **Pitch Bend** to paint dynamics and automation.
4. **Loop or Trim a section:**
   - Drag along the top edge of the time ruler (or hold `Shift` and drag the ruler) to set a range.
   - Press `L` (or click the Loop icon) to loop playback within that range.
   - Click **Trim** to crop the file to that range (undoable with `Ctrl+Z`), then press **Save** (`Ctrl+S`).
5. **Export to WAV:** Click **WAV** in the toolbar to render the current mix offline and choose where to save the `.wav` file.

---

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
| `Ctrl+C` / `Cmd+C` | Copy selected notes |
| `Ctrl+V` / `Cmd+V` | Paste notes at playhead |
| `Ctrl+D` / `Cmd+D` | Duplicate selected notes |
| `Ctrl+A` / `Cmd+A` | Select all notes in active track |
| `↑` / `↓` (`+ Shift`) | Transpose selected notes by semitone (or octave) |
| `Ctrl+Wheel` | Zoom horizontally around cursor |
| `Alt+Wheel` | Zoom vertically (row height) |
| `Shift+Wheel` | Scroll horizontally |
| `Middle-click drag` | Pan piano roll |
| `F` | Fit song to view |
| `I` | Toggle MIDI Event Inspector |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+S` / `Cmd+S` | Save `.mid` file |

---

## Supported Formats

| Feature | Support |
| --- | --- |
| Standard MIDI File Format 0 | Read (multi-channel files split into separate tracks automatically) |
| Standard MIDI File Format 1 | Read & Write |
| RIFF/RMID wrapper | Read |
| Running status & VLQ timing | Read |
| Tempo maps & time signatures | Read & Write (accurate tick ↔ seconds conversion across changes) |
| Control Changes & Pitch Bend | Read & Write (CC64 Sustain & Pitch Bend synthesized & editable) |
| GM Drums (Channel 10) | Dedicated drum synthesizer & GM drum pad lane labels |
| Audio export | 16-bit Stereo PCM `.wav` (44.1 kHz) |

---

## Development

```bash
git clone https://github.com/projectmadlad/Midi-Studio.git
cd Midi-Studio
npm install
npm run check      # Typecheck (extension + webview), build, and run unit tests
npm run package    # Production build + package .vsix
```

Press `F5` in VS Code or Cursor to launch an Extension Development Host with the included sample MIDI files (`samples/midnight-groove.mid` and `samples/prelude-in-c.mid`).

## License

[MIT](LICENSE)
