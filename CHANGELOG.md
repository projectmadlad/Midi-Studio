# Changelog

All notable changes to **MIDI Studio** are documented in this file.

## [0.1.0] - 2026-12-18

Initial public release for VS Code and Cursor.

### Added
- **Custom MIDI Editor:** Automatically opens `.mid` and `.midi` files via VS Code's `CustomEditorProvider`, with native Save (`Ctrl+S`), Save As, Revert, Hot Exit backup, and Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`).
- **Commands:** `MIDI Studio: Create New MIDI File` and Explorer context menu `Open in MIDI Studio`.
- **Standard MIDI File Engine:** Self-contained, zero-dependency parser and writer for SMF Type 0 and Type 1 (running status, tempo maps, time and key signatures, Control Changes, Pitch Bend, and Channel 10 percussion).
- **Offline Multi-Timbral Web Audio Synth:** Lookahead playback scheduler across all 128 General MIDI programs, dedicated Channel 10 drum kit synthesis, procedural room reverb, dynamics compressor, and live 10-segment LED peak meter.
- **Interactive Piano Roll & Overview Minimap:** Full-song minimap with draggable viewport lens, tonal piano keys (or GM drum pad labels for drum tracks), alternating bar shading, Select/Move/Resize (`V`), Draw (`B`), marquee multi-select, Copy/Paste (`Ctrl+C`/`Ctrl+V`), Duplicate (`Ctrl+D`), Quantize (`Q`), Transpose (`↑`/`↓`), grid snap (`1/4`–`1/32` or `Off`), and A-B looping (`L`).
- **Controller Lanes:** Switchable bottom lane for **Velocity**, **Sustain (CC64)**, and **Pitch Bend (±2 semitones)**, with live sustain hold and pitch-bend automation applied during playback.
- **Trim to Range:** Select any range on the top edge of the ruler and click **Trim** to crop notes, CC, pitch bends, and tempo/meter events cleanly to start at Bar 1.
- **Metronome & Global Transpose:** Toggleable beat/downbeat click track (`M`) and real-time melodic playback transpose (`-12` to `+12` semitones).
- **Offline WAV Export:** Render the current arrangement (including track mix, sustain, pitch bend, speed, and transpose) directly to a 16-bit stereo `.wav` file via `OfflineAudioContext`.
- **MIDI Event Inspector:** Collapsible drawer (`I`) displaying song metadata (length, tempo, meter, key) and a filterable event list (`All`, `Notes`, `CC`, `Bend`, `Meta`) with click-to-jump playback positioning.
- **Native Theme Integration:** Automatically inherits your VS Code / Cursor Dark or Light workbench theme tokens.
