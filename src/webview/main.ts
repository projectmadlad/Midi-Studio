import { GM_DRUM_NAMES, GM_INSTRUMENTS, midiToNoteName } from '../shared/gmInstruments';
import { computeTotalTicks, nextId } from '../shared/midiParser';
import { formatSeconds } from '../shared/tempoMap';
import {
  HostToWebviewMessage,
  MidiSong,
  MidiTrack,
  TRACK_PALETTE,
  WebviewToHostMessage,
} from '../shared/types';
import { ICONS } from './icons';
import { EditorTool, PianoRollView } from './pianoRoll';
import { MidiPlayer } from './player';
import { WebAudioSynth } from './synth';

interface VsCodeApi {
  postMessage(message: WebviewToHostMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();

class MidiStudioApp {
  private song: MidiSong | null = null;
  private fileName = 'Untitled.mid';
  private isDirty = false;
  private activeTrackId: string | null = null;

  private readonly synth = new WebAudioSynth();
  private readonly player = new MidiPlayer(this.synth);
  private pianoRoll!: PianoRollView;

  private btnPlay!: HTMLButtonElement;
  private btnLoop!: HTMLButtonElement;
  private btnSave!: HTMLButtonElement;
  private btnFollow!: HTMLButtonElement;
  private btnToolSelect!: HTMLButtonElement;
  private btnToolDraw!: HTMLButtonElement;
  private lcdBarBeat!: HTMLElement;
  private lcdTime!: HTMLElement;
  private bpmInput!: HTMLInputElement;
  private speedSelect!: HTMLSelectElement;
  private snapSelect!: HTMLSelectElement;
  private ledSegments: HTMLElement[] = [];
  private trackSidebar!: HTMLElement;
  private trackListEl!: HTMLElement;
  private sidebarCountEl!: HTMLElement;
  private velocityPanel!: HTMLElement;
  private emptyHintEl!: HTMLElement;
  private statusFileEl!: HTMLElement;
  private statusMetaEl!: HTMLElement;
  private statusCursorEl!: HTMLElement;

  constructor() {
    this.mountShell();
    this.bindGlobalEvents();
    this.startRenderLoop();

    window.addEventListener('message', (event: MessageEvent<HostToWebviewMessage>) => {
      this.handleHostMessage(event.data);
    });

    vscode.postMessage({ type: 'ready' });
  }

  private mountShell(): void {
    const root = document.getElementById('app')!;
    const ledMarkup = Array.from({ length: 12 }, () => '<span class="led-seg"></span>').join('');

    root.innerHTML = `
      <div class="studio-shell">
        <header class="transport-bar" role="toolbar" aria-label="MIDI Transport and Editing Controls">
          <div class="transport-group">
            <button id="btn-sidebar" class="btn btn-icon active" aria-label="Toggle tracks panel" title="Toggle Tracks Panel">${ICONS.sidebar}</button>
          </div>

          <div class="transport-deck" role="group" aria-label="Playback transport">
            <button id="btn-play" class="btn btn-play" aria-label="Play or pause" title="Play / Pause (Space)">${ICONS.play}</button>
            <button id="btn-stop" class="btn btn-icon" aria-label="Stop and rewind" title="Stop & Rewind (Enter)">${ICONS.stop}</button>
            <button id="btn-loop" class="btn btn-icon" aria-label="Toggle loop" title="Toggle Loop (L) — Drag top of ruler to set range">${ICONS.loop}</button>
          </div>

          <div class="lcd-display" aria-label="Playback position and tempo">
            <div class="lcd-field">
              <span class="lcd-label">Bar</span>
              <span id="lcd-barbeat" class="lcd-value amber">001:1</span>
            </div>
            <div class="lcd-field">
              <span class="lcd-label">Time</span>
              <span id="lcd-time" class="lcd-value">00:00.0</span>
            </div>
            <div class="lcd-field">
              <span class="lcd-label">BPM</span>
              <input id="bpm-input" class="bpm-input" type="number" min="20" max="320" step="1" value="120" aria-label="Tempo BPM" title="Song Tempo (BPM)" />
            </div>
          </div>

          <div class="transport-group">
            <label class="field-inline" title="Playback Speed Multiplier">
              <span class="btn-label-hide-sm">Speed</span>
              <select id="speed-select" class="select-control" aria-label="Playback speed">
                <option value="0.5">0.5×</option>
                <option value="0.75">0.75×</option>
                <option value="1" selected>1.0×</option>
                <option value="1.25">1.25×</option>
                <option value="1.5">1.5×</option>
                <option value="2">2.0×</option>
              </select>
            </label>
          </div>

          <div class="transport-divider"></div>

          <div class="transport-group">
            <div class="segmented" role="group" aria-label="Edit Tool">
              <button id="tool-select" class="active" title="Select / Move / Resize (V)">${ICONS.cursor}<span class="btn-label-hide-sm">Select</span></button>
              <button id="tool-draw" title="Draw Notes (B)">${ICONS.pencil}<span class="btn-label-hide-sm">Draw</span></button>
            </div>
            <label class="field-inline" title="Grid Snap Quantization">
              <span class="btn-label-hide-sm">Snap</span>
              <select id="snap-select" class="select-control" aria-label="Grid snap">
                <option value="1">1/4</option>
                <option value="0.5">1/8</option>
                <option value="0.25" selected>1/16</option>
                <option value="0.125">1/32</option>
                <option value="0">Off</option>
              </select>
            </label>
          </div>

          <div class="transport-divider"></div>

          <div class="transport-group">
            <button id="btn-zoom-out" class="btn btn-icon btn-ghost" aria-label="Zoom out" title="Zoom Out (Ctrl + Wheel)">${ICONS.zoomOut}</button>
            <button id="btn-zoom-in" class="btn btn-icon btn-ghost" aria-label="Zoom in" title="Zoom In (Ctrl + Wheel)">${ICONS.zoomIn}</button>
            <button id="btn-fit" class="btn btn-ghost" aria-label="Fit song to view" title="Fit Song to View (F)">${ICONS.fit}<span class="btn-label-hide-sm">Fit</span></button>
            <button id="btn-follow" class="btn active" aria-label="Auto-follow playhead" title="Auto-Follow Playhead">${ICONS.follow}<span class="btn-label-hide-sm">Follow</span></button>
          </div>

          <div class="transport-divider"></div>

          <div class="transport-group">
            <button id="btn-undo" class="btn btn-icon btn-ghost" aria-label="Undo" title="Undo (Ctrl+Z)">${ICONS.undo}</button>
            <button id="btn-redo" class="btn btn-icon btn-ghost" aria-label="Redo" title="Redo (Ctrl+Shift+Z)">${ICONS.redo}</button>
            <button id="btn-save" class="btn btn-save" aria-label="Save MIDI file" title="Save MIDI File (Ctrl+S)">
              <span class="dirty-dot"></span>${ICONS.save}<span class="btn-label-hide-sm">Save</span>
            </button>
          </div>

          <div class="transport-spacer"></div>

          <div class="master-volume" title="Master Output Volume">
            ${ICONS.volume}
            <input id="master-vol" class="studio-slider volume-slider" type="range" min="0" max="1" step="0.01" value="0.8" aria-label="Master output volume" />
            <div id="led-meter" class="led-meter" aria-hidden="true">${ledMarkup}</div>
          </div>
        </header>

        <div class="workspace">
          <aside id="track-sidebar" class="track-sidebar" aria-label="Tracks">
            <div class="sidebar-header">
              <span class="sidebar-title">Tracks <span id="sidebar-count" class="sidebar-count">0</span></span>
              <div class="sidebar-actions">
                <button id="btn-add-track" class="btn btn-xs" title="Add Melodic Track">${ICONS.plus}Track</button>
                <button id="btn-add-drum" class="btn btn-xs" title="Add Drum Track">${ICONS.plus}Drums</button>
              </div>
            </div>
            <div id="track-list" class="track-list"></div>
          </aside>

          <main class="editor-column">
            <div class="minimap-bar" title="Song overview — click or drag to jump">
              <canvas id="minimap-canvas" class="minimap-canvas"></canvas>
            </div>

            <div class="piano-roll-wrap">
              <canvas id="piano-roll-canvas" class="piano-roll-canvas"></canvas>
              <div id="empty-hint" class="empty-hint" role="status">
                <strong>Empty MIDI canvas</strong>
                <span>Double-click grid or press <kbd>B</kbd> to draw notes · <kbd>Space</kbd> to play</span>
              </div>
            </div>

            <section id="velocity-panel" class="velocity-panel" aria-label="Velocity editor">
              <div id="velocity-header" class="velocity-header">
                <span class="velocity-title-group">
                  <span class="velocity-chevron">${ICONS.chevronDown}</span>
                  <span class="velocity-title">Velocity</span>
                </span>
                <span class="velocity-hint">Drag across stems to shape note dynamics</span>
              </div>
              <div class="velocity-canvas-wrap">
                <canvas id="velocity-canvas" class="velocity-canvas"></canvas>
              </div>
            </section>
          </main>
        </div>

        <footer class="status-bar">
          <span id="status-file" class="status-item status-mono">Loading…</span>
          <span id="status-meta" class="status-item"></span>
          <span id="status-cursor" class="status-item status-mono"></span>
          <span class="status-spacer"></span>
          <span class="status-hints">
            <kbd>Space</kbd> Play · <kbd>Dbl-Click</kbd> Add/Remove · <kbd>Del</kbd> Delete · <kbd>↑/↓</kbd> Transpose · <kbd>Ctrl+D</kbd> Duplicate
          </span>
        </footer>
      </div>
    `;

    this.btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
    this.btnLoop = document.getElementById('btn-loop') as HTMLButtonElement;
    this.btnSave = document.getElementById('btn-save') as HTMLButtonElement;
    this.btnFollow = document.getElementById('btn-follow') as HTMLButtonElement;
    this.btnToolSelect = document.getElementById('tool-select') as HTMLButtonElement;
    this.btnToolDraw = document.getElementById('tool-draw') as HTMLButtonElement;
    this.lcdBarBeat = document.getElementById('lcd-barbeat')!;
    this.lcdTime = document.getElementById('lcd-time')!;
    this.bpmInput = document.getElementById('bpm-input') as HTMLInputElement;
    this.speedSelect = document.getElementById('speed-select') as HTMLSelectElement;
    this.snapSelect = document.getElementById('snap-select') as HTMLSelectElement;
    this.ledSegments = Array.from(document.querySelectorAll('#led-meter .led-seg'));
    this.trackSidebar = document.getElementById('track-sidebar')!;
    this.trackListEl = document.getElementById('track-list')!;
    this.sidebarCountEl = document.getElementById('sidebar-count')!;
    this.velocityPanel = document.getElementById('velocity-panel')!;
    this.emptyHintEl = document.getElementById('empty-hint')!;
    this.statusFileEl = document.getElementById('status-file')!;
    this.statusMetaEl = document.getElementById('status-meta')!;
    this.statusCursorEl = document.getElementById('status-cursor')!;

    const pianoCanvas = document.getElementById('piano-roll-canvas') as HTMLCanvasElement;
    const velocityCanvas = document.getElementById('velocity-canvas') as HTMLCanvasElement;
    const minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;

    this.pianoRoll = new PianoRollView(pianoCanvas, velocityCanvas, minimapCanvas, this.player, {
      onCommitEdit: (label) => this.commitEdit(label),
      onHoverInfo: (info) => {
        if (!info || !this.song) {
          this.statusCursorEl.textContent = '';
          return;
        }
        const active = this.pianoRoll.getActiveTrack();
        const pitchLabel = active?.isDrum
          ? `${GM_DRUM_NAMES[info.pitch] ?? midiToNoteName(info.pitch)} (${info.pitch})`
          : midiToNoteName(info.pitch);
        const bbt = this.player.getTempoMap()?.tickToBarBeatTick(info.tick);
        const pos = bbt ? `Bar ${bbt.bar}:${bbt.beat}` : `Tick ${info.tick}`;
        const vel = info.velocity !== undefined ? `  Vel ${info.velocity}` : '';
        this.statusCursorEl.textContent = `${pitchLabel}  ${pos}${vel}`;
      },
      onSelectionChange: () => {
        this.updateMetaStatus();
      },
      onActiveTrackChange: (trackId) => {
        this.activeTrackId = trackId;
        this.renderTrackList();
      },
    });

    this.player.onPlayStateChange = (playing) => {
      this.btnPlay.innerHTML = playing ? ICONS.pause : ICONS.play;
      this.btnPlay.classList.toggle('playing', playing);
    };

    document.getElementById('btn-sidebar')!.addEventListener('click', (e) => {
      const collapsed = this.trackSidebar.classList.toggle('collapsed');
      (e.currentTarget as HTMLElement).classList.toggle('active', !collapsed);
      setTimeout(() => this.pianoRoll.resize(), 160);
    });

    this.btnPlay.addEventListener('click', () => this.player.togglePlay());
    document.getElementById('btn-stop')!.addEventListener('click', () => this.player.stop());

    this.btnLoop.addEventListener('click', () => {
      this.player.loopEnabled = !this.player.loopEnabled;
      if (this.player.loopEnabled && this.song && this.player.loopEndTick <= this.player.loopStartTick) {
        this.player.loopStartTick = 0;
        this.player.loopEndTick = Math.min(this.song.totalTicks, this.song.ppq * 16);
      }
      this.btnLoop.classList.toggle('active', this.player.loopEnabled);
    });

    this.bpmInput.addEventListener('change', () => {
      if (!this.song) return;
      const bpm = Math.max(20, Math.min(320, Number(this.bpmInput.value) || 120));
      this.bpmInput.value = String(Math.round(bpm));
      const us = Math.round(60_000_000 / bpm);
      if (this.song.tempos.length === 0) {
        this.song.tempos.push({ tick: 0, microsecondsPerBeat: us, bpm });
      } else {
        this.song.tempos[0] = { tick: this.song.tempos[0].tick, microsecondsPerBeat: us, bpm };
      }
      this.commitEdit(`Set tempo to ${Math.round(bpm)} BPM`);
    });

    this.speedSelect.addEventListener('change', () => {
      this.player.setSpeedMultiplier(Number(this.speedSelect.value) || 1);
    });

    this.snapSelect.addEventListener('change', () => {
      this.pianoRoll.snapQuarterFraction = Number(this.snapSelect.value);
    });

    this.btnToolSelect.addEventListener('click', () => this.setTool('select'));
    this.btnToolDraw.addEventListener('click', () => this.setTool('draw'));

    document.getElementById('btn-zoom-in')!.addEventListener('click', () => this.pianoRoll.zoomHorizontal(1.3));
    document.getElementById('btn-zoom-out')!.addEventListener('click', () => this.pianoRoll.zoomHorizontal(1 / 1.3));
    document.getElementById('btn-fit')!.addEventListener('click', () => this.pianoRoll.fitView());

    this.btnFollow.addEventListener('click', () => {
      this.pianoRoll.followPlayhead = !this.pianoRoll.followPlayhead;
      this.btnFollow.classList.toggle('active', this.pianoRoll.followPlayhead);
    });

    document.getElementById('btn-undo')!.addEventListener('click', () => vscode.postMessage({ type: 'requestUndo' }));
    document.getElementById('btn-redo')!.addEventListener('click', () => vscode.postMessage({ type: 'requestRedo' }));
    this.btnSave.addEventListener('click', () => vscode.postMessage({ type: 'requestSave' }));

    (document.getElementById('master-vol') as HTMLInputElement).addEventListener('input', (e) => {
      this.synth.setVolume(Number((e.target as HTMLInputElement).value));
    });

    document.getElementById('btn-add-track')!.addEventListener('click', () => this.addTrack(false));
    document.getElementById('btn-add-drum')!.addEventListener('click', () => this.addTrack(true));

    document.getElementById('velocity-header')!.addEventListener('click', () => {
      this.velocityPanel.classList.toggle('collapsed');
      setTimeout(() => this.pianoRoll.resize(), 20);
    });
  }

  private setTool(tool: EditorTool): void {
    this.pianoRoll.tool = tool;
    this.btnToolSelect.classList.toggle('active', tool === 'select');
    this.btnToolDraw.classList.toggle('active', tool === 'draw');
  }

  private bindGlobalEvents(): void {
    const resizeObserver = new ResizeObserver(() => this.pianoRoll.resize());
    resizeObserver.observe(document.getElementById('app')!);

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        vscode.postMessage({ type: 'requestSave' });
        return;
      }

      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          vscode.postMessage({ type: 'requestRedo' });
        } else {
          vscode.postMessage({ type: 'requestUndo' });
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        vscode.postMessage({ type: 'requestRedo' });
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        this.pianoRoll.selectAllInActiveTrack();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        this.pianoRoll.duplicateSelected();
        return;
      }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          this.player.togglePlay();
          break;
        case 'Enter':
        case 'Home':
          e.preventDefault();
          this.player.stop();
          break;
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          this.pianoRoll.deleteSelectedNotes();
          break;
        case 'ArrowUp':
          e.preventDefault();
          this.pianoRoll.transposeSelected(e.shiftKey ? 12 : 1);
          break;
        case 'ArrowDown':
          e.preventDefault();
          this.pianoRoll.transposeSelected(e.shiftKey ? -12 : -1);
          break;
        case 'v':
        case 'V':
          this.setTool('select');
          break;
        case 'b':
        case 'B':
          this.setTool('draw');
          break;
        case 'l':
        case 'L':
          this.btnLoop.click();
          break;
        case 'f':
        case 'F':
          this.pianoRoll.fitView();
          break;
      }
    });
  }

  private handleHostMessage(msg: HostToWebviewMessage): void {
    switch (msg.type) {
      case 'load':
        this.fileName = msg.fileName;
        this.loadSong(msg.song, msg.isDirty, false);
        break;
      case 'update':
        this.loadSong(msg.song, msg.isDirty, true);
        break;
      case 'dirtyState':
        this.setDirty(msg.isDirty);
        break;
      case 'error':
        this.statusFileEl.textContent = `Error: ${msg.message}`;
        break;
    }
  }

  private loadSong(song: MidiSong, isDirty: boolean, preserveViewport: boolean): void {
    this.song = song;
    this.setDirty(isDirty);

    if (!this.activeTrackId || !song.tracks.some((t) => t.id === this.activeTrackId)) {
      this.activeTrackId = song.tracks[0]?.id ?? null;
    }

    this.player.setSong(song);
    this.pianoRoll.setSong(song, preserveViewport);

    const initialBpm = Math.round(song.tempos[0]?.bpm ?? 120);
    this.bpmInput.value = String(initialBpm);

    this.renderTrackList();
    this.updateMetaStatus();
  }

  private setDirty(dirty: boolean): void {
    this.isDirty = dirty;
    this.btnSave.classList.toggle('dirty', dirty);
  }

  private commitEdit(label: string): void {
    if (!this.song) return;
    this.song.totalTicks = computeTotalTicks(this.song.tracks, this.song.ppq);
    this.player.setSong(this.song);
    this.setDirty(true);
    this.renderTrackList();
    this.updateMetaStatus();

    vscode.postMessage({
      type: 'commitEdit',
      label,
      song: this.song,
    });
  }

  private addTrack(isDrum: boolean): void {
    if (!this.song) return;
    const usedChannels = new Set(this.song.tracks.map((t) => t.channel));
    let channel = 9;
    if (!isDrum) {
      channel = 0;
      for (let c = 0; c < 16; c++) {
        if (c === 9) continue;
        if (!usedChannels.has(c)) {
          channel = c;
          break;
        }
      }
    }

    const idx = this.song.tracks.length;
    const newTrack: MidiTrack = {
      id: nextId('t'),
      name: isDrum ? 'Drum Kit' : `Track ${idx + 1}`,
      channel,
      program: isDrum ? 0 : (idx * 8) % 88,
      color: TRACK_PALETTE[idx % TRACK_PALETTE.length],
      muted: false,
      solo: false,
      volume: 0.85,
      isDrum,
      notes: [],
      controlChanges: [],
      pitchBends: [],
    };

    this.song.tracks.push(newTrack);
    this.activeTrackId = newTrack.id;
    this.pianoRoll.setActiveTrack(newTrack.id);
    this.commitEdit(isDrum ? 'Add drum track' : 'Add track');
  }

  private renderTrackList(): void {
    if (!this.song) return;
    this.sidebarCountEl.textContent = String(this.song.tracks.length);
    this.trackListEl.innerHTML = '';

    for (const track of this.song.tracks) {
      const card = document.createElement('div');
      card.className = 'track-card';
      if (track.id === this.activeTrackId) card.classList.add('selected');
      if (track.muted) card.classList.add('muted');
      card.style.setProperty('--track-color', track.color);

      card.addEventListener('click', (e) => {
        const tag = (e.target as HTMLElement).tagName;
        if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'INPUT') return;
        this.activeTrackId = track.id;
        this.pianoRoll.setActiveTrack(track.id);
        this.renderTrackList();
      });

      const topRow = document.createElement('div');
      topRow.className = 'track-row-top';

      const colorDot = document.createElement('button');
      colorDot.className = 'track-color-dot';
      colorDot.type = 'button';
      colorDot.title = 'Click to cycle track color';
      colorDot.setAttribute('aria-label', `Change color for ${track.name}`);
      colorDot.addEventListener('click', (e) => {
        e.stopPropagation();
        const currIdx = TRACK_PALETTE.indexOf(track.color as (typeof TRACK_PALETTE)[number]);
        track.color = TRACK_PALETTE[(currIdx + 1) % TRACK_PALETTE.length];
        this.renderTrackList();
      });

      const nameInput = document.createElement('input');
      nameInput.className = 'track-name-input';
      nameInput.type = 'text';
      nameInput.value = track.name;
      nameInput.setAttribute('aria-label', 'Track name');
      nameInput.title = 'Click to rename track';
      nameInput.addEventListener('focus', () => {
        this.activeTrackId = track.id;
        this.pianoRoll.setActiveTrack(track.id);
      });
      nameInput.addEventListener('change', () => {
        const trimmed = nameInput.value.trim();
        if (trimmed && trimmed !== track.name) {
          track.name = trimmed;
          this.commitEdit('Rename track');
        } else {
          nameInput.value = track.name;
        }
      });

      const badge = document.createElement('span');
      badge.className = track.isDrum ? 'track-badge drum' : 'track-badge';
      badge.textContent = track.isDrum ? 'Ch 10' : `Ch ${track.channel + 1}`;

      topRow.append(colorDot, nameInput, badge);

      if (this.song.tracks.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.className = 'track-delete-btn';
        delBtn.innerHTML = ICONS.trash;
        delBtn.setAttribute('aria-label', `Delete track ${track.name}`);
        delBtn.title = 'Delete track';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!this.song || this.song.tracks.length <= 1) return;
          this.song.tracks = this.song.tracks.filter((t) => t.id !== track.id);
          if (this.activeTrackId === track.id) {
            this.activeTrackId = this.song.tracks[0].id;
            this.pianoRoll.setActiveTrack(this.activeTrackId);
          }
          this.commitEdit(`Delete track "${track.name}"`);
        });
        topRow.appendChild(delBtn);
      }

      const progSelect = document.createElement('select');
      progSelect.className = 'track-program-select';
      progSelect.setAttribute('aria-label', `Instrument for ${track.name}`);
      if (track.isDrum) {
        const opt = document.createElement('option');
        opt.value = '0';
        opt.textContent = 'Standard Drum Kit (GM Ch 10)';
        progSelect.appendChild(opt);
        progSelect.disabled = true;
      } else {
        GM_INSTRUMENTS.forEach((instName, idx) => {
          const opt = document.createElement('option');
          opt.value = String(idx);
          opt.textContent = `${String(idx + 1).padStart(3, '0')} ${instName}`;
          if (idx === track.program) opt.selected = true;
          progSelect.appendChild(opt);
        });
        progSelect.addEventListener('change', () => {
          track.program = Number(progSelect.value) || 0;
          this.synth.previewNote(60, track.program, false, 96, 0.35);
          this.commitEdit(`Change instrument to ${GM_INSTRUMENTS[track.program]}`);
        });
      }

      const ctrlRow = document.createElement('div');
      ctrlRow.className = 'track-row-controls';

      const muteBtn = document.createElement('button');
      muteBtn.className = `track-toggle mute ${track.muted ? 'active' : ''}`;
      muteBtn.textContent = 'M';
      muteBtn.setAttribute('aria-label', `Mute ${track.name}`);
      muteBtn.setAttribute('aria-pressed', String(track.muted));
      muteBtn.title = 'Mute track';
      muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        track.muted = !track.muted;
        this.renderTrackList();
      });

      const soloBtn = document.createElement('button');
      soloBtn.className = `track-toggle solo ${track.solo ? 'active' : ''}`;
      soloBtn.textContent = 'S';
      soloBtn.setAttribute('aria-label', `Solo ${track.name}`);
      soloBtn.setAttribute('aria-pressed', String(track.solo));
      soloBtn.title = 'Solo track';
      soloBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        track.solo = !track.solo;
        this.renderTrackList();
      });

      const volSlider = document.createElement('input');
      volSlider.className = 'studio-slider track-vol-slider';
      volSlider.type = 'range';
      volSlider.min = '0';
      volSlider.max = '1';
      volSlider.step = '0.01';
      volSlider.value = String(track.volume);
      volSlider.setAttribute('aria-label', `Volume for ${track.name}`);
      volSlider.title = 'Track mix volume';
      volSlider.addEventListener('input', () => {
        track.volume = Number(volSlider.value);
      });

      const countEl = document.createElement('span');
      countEl.className = 'track-note-count';
      countEl.textContent = `${track.notes.length}n`;
      countEl.title = `${track.notes.length} notes`;

      ctrlRow.append(muteBtn, soloBtn, volSlider, countEl);
      card.append(topRow, progSelect, ctrlRow);
      this.trackListEl.appendChild(card);
    }
  }

  private updateMetaStatus(): void {
    if (!this.song) return;
    const totalNotes = this.song.tracks.reduce((acc, t) => acc + t.notes.length, 0);
    const ts = this.song.timeSignatures[0] ?? { numerator: 4, denominator: 4 };
    const sel = this.pianoRoll.getSelectedNoteIds().size;
    const selText = sel > 0 ? ` · ${sel} selected` : '';
    this.statusFileEl.textContent = `${this.fileName}${this.isDirty ? ' •' : ''}`;
    this.statusMetaEl.textContent = `SMF ${this.song.format} · ${this.song.ppq} PPQ · ${ts.numerator}/${ts.denominator} · ${this.song.tracks.length} tracks · ${totalNotes} notes${selText}`;
    this.emptyHintEl.classList.toggle('visible', totalNotes === 0);
  }

  private updateLedMeter(level: number): void {
    const litCount = Math.round(level * this.ledSegments.length);
    for (let i = 0; i < this.ledSegments.length; i++) {
      const seg = this.ledSegments[i];
      if (i < litCount) {
        const cls = i >= 10 ? 'led-seg lit-red' : i >= 7 ? 'led-seg lit-amber' : 'led-seg lit-green';
        if (seg.className !== cls) seg.className = cls;
      } else if (seg.className !== 'led-seg') {
        seg.className = 'led-seg';
      }
    }
  }

  private startRenderLoop(): void {
    const tickFrame = () => {
      this.pianoRoll.render();

      const tempoMap = this.player.getTempoMap();
      if (tempoMap) {
        const curTick = this.player.getCurrentTick();
        const curSec = this.player.getCurrentSeconds();
        const bbt = tempoMap.tickToBarBeatTick(curTick);
        this.lcdBarBeat.textContent = `${String(bbt.bar).padStart(3, '0')}:${bbt.beat}`;
        this.lcdTime.textContent = formatSeconds(curSec);
      }

      this.updateLedMeter(this.synth.getPeakLevel());
      this.btnLoop.classList.toggle('active', this.player.loopEnabled);

      requestAnimationFrame(tickFrame);
    };
    requestAnimationFrame(tickFrame);
  }
}

new MidiStudioApp();
