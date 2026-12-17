import { GM_DRUM_NAMES, isBlackKey, midiToNoteName } from '../shared/gmInstruments';
import { nextId } from '../shared/midiParser';
import { MidiNote, MidiSong, MidiTrack } from '../shared/types';
import { MidiPlayer } from './player';

export type EditorTool = 'select' | 'draw';
export type ControllerLaneMode = 'velocity' | 'sustain' | 'pitchbend';

interface ClipboardNote {
  midi: number;
  offsetTicks: number;
  durationTicks: number;
  velocity: number;
}

export interface PianoRollCallbacks {
  onCommitEdit: (label: string) => void;
  onHoverInfo: (info: { pitch: number; tick: number; velocity?: number } | null) => void;
  onSelectionChange: (count: number) => void;
  onActiveTrackChange: (trackId: string) => void;
}

interface CanvasTheme {
  bgRoot: string;
  bgPanel: string;
  rowWhite: string;
  rowBlack: string;
  barAltOverlay: string;
  rowHoverOverlay: string;
  rowSep: string;
  rowOctaveSep: string;
  barLine: string;
  beatLine: string;
  subLine: string;
  borderStrong: string;
  rulerText: string;
  mutedText: string;
  keyWhite: string;
  keyBlack: string;
  keyBlackHighlight: string;
  keyLabel: string;
  drumBg: string;
  drumNamedBg: string;
  drumText: string;
  minimapBg: string;
  minimapLens: string;
  minimapLensBorder: string;
  playhead: string;
  selectionStroke: string;
}

const DARK_THEME: CanvasTheme = {
  bgRoot: '#121419',
  bgPanel: '#181b22',
  rowWhite: '#171a21',
  rowBlack: '#111318',
  barAltOverlay: 'rgba(255, 255, 255, 0.022)',
  rowHoverOverlay: 'rgba(245, 166, 35, 0.065)',
  rowSep: 'rgba(255, 255, 255, 0.032)',
  rowOctaveSep: 'rgba(255, 255, 255, 0.12)',
  barLine: 'rgba(255, 255, 255, 0.14)',
  beatLine: 'rgba(255, 255, 255, 0.055)',
  subLine: 'rgba(255, 255, 255, 0.025)',
  borderStrong: 'rgba(255, 255, 255, 0.13)',
  rulerText: '#c5ccd9',
  mutedText: '#757f94',
  keyWhite: '#eae7df',
  keyBlack: '#1d2129',
  keyBlackHighlight: '#323846',
  keyLabel: '#4a5160',
  drumBg: '#161920',
  drumNamedBg: '#212632',
  drumText: '#bcc4d4',
  minimapBg: '#101217',
  minimapLens: 'rgba(245, 166, 35, 0.12)',
  minimapLensBorder: 'rgba(245, 166, 35, 0.72)',
  playhead: '#f5a623',
  selectionStroke: '#ffffff',
};

const LIGHT_THEME: CanvasTheme = {
  bgRoot: '#edf0f5',
  bgPanel: '#f7f8fa',
  rowWhite: '#f8f9fb',
  rowBlack: '#eef1f6',
  barAltOverlay: 'rgba(15, 23, 42, 0.028)',
  rowHoverOverlay: 'rgba(217, 130, 11, 0.09)',
  rowSep: 'rgba(15, 23, 42, 0.055)',
  rowOctaveSep: 'rgba(15, 23, 42, 0.18)',
  barLine: 'rgba(15, 23, 42, 0.18)',
  beatLine: 'rgba(15, 23, 42, 0.08)',
  subLine: 'rgba(15, 23, 42, 0.04)',
  borderStrong: 'rgba(15, 23, 42, 0.16)',
  rulerText: '#333d4f',
  mutedText: '#6d788e',
  keyWhite: '#ffffff',
  keyBlack: '#29303d',
  keyBlackHighlight: '#414b5e',
  keyLabel: '#596479',
  drumBg: '#eef1f6',
  drumNamedBg: '#ffffff',
  drumText: '#323b4c',
  minimapBg: '#e7ebf2',
  minimapLens: 'rgba(217, 130, 11, 0.14)',
  minimapLensBorder: 'rgba(217, 130, 11, 0.85)',
  playhead: '#d9820b',
  selectionStroke: '#141923',
};

type DragState =
  | { kind: 'none' }
  | { kind: 'scrub' }
  | { kind: 'loop'; anchorTick: number }
  | { kind: 'keyboard'; lastMidi: number }
  | { kind: 'pan'; startX: number; startY: number; origScrollTick: number; origScrollY: number }
  | { kind: 'marquee'; startX: number; startY: number; currX: number; currY: number; additive: boolean }
  | {
      kind: 'move';
      anchorTick: number;
      anchorMidi: number;
      moved: boolean;
      originals: Map<string, { trackId: string; note: MidiNote; startTick: number; midi: number }>;
    }
  | {
      kind: 'resize';
      anchorTick: number;
      moved: boolean;
      originals: Map<string, { note: MidiNote; durationTicks: number }>;
    }
  | {
      kind: 'draw';
      track: MidiTrack;
      note: MidiNote;
      anchorTick: number;
    };

export class PianoRollView {
  private readonly pianoWidth = 78;
  private readonly rulerHeight = 32;
  private readonly totalPitches = 128;

  private song: MidiSong | null = null;
  private activeTrackId: string | null = null;
  private selectedNoteIds = new Set<string>();

  public tool: EditorTool = 'select';
  public laneMode: ControllerLaneMode = 'velocity';
  /** Snap step as fraction of a quarter note: 1 = 1/4, 0.5 = 1/8, 0.25 = 1/16, 0.125 = 1/32, 0 = off */
  public snapQuarterFraction = 0.25;
  public followPlayhead = true;

  private clipboard: ClipboardNote[] = [];

  private pxPerTick = 0.22;
  private rowHeight = 16;
  private scrollTick = 0;
  private scrollY = 0;

  private drag: DragState = { kind: 'none' };
  private velocityDragging = false;
  private velocityChanged = false;
  private minimapDragging = false;
  private hoverNoteId: string | null = null;
  private hoverMidi: number | null = null;
  private lastDefaultDurationTicks = 240;

  private mainCtx: CanvasRenderingContext2D;
  private velCtx: CanvasRenderingContext2D;
  private mapCtx: CanvasRenderingContext2D;
  private width = 800;
  private height = 500;
  private velWidth = 800;
  private velHeight = 84;
  private mapWidth = 800;
  private mapHeight = 36;
  private dpr = window.devicePixelRatio || 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly velocityCanvas: HTMLCanvasElement,
    private readonly minimapCanvas: HTMLCanvasElement,
    private readonly player: MidiPlayer,
    private readonly callbacks: PianoRollCallbacks
  ) {
    const mCtx = canvas.getContext('2d');
    const vCtx = velocityCanvas.getContext('2d');
    const mpCtx = minimapCanvas.getContext('2d');
    if (!mCtx || !vCtx || !mpCtx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.mainCtx = mCtx;
    this.velCtx = vCtx;
    this.mapCtx = mpCtx;

    this.bindEvents();
    this.resize();
  }

  private getTheme(): CanvasTheme {
    return document.body.classList.contains('vscode-light') ? LIGHT_THEME : DARK_THEME;
  }

  public setSong(song: MidiSong, preserveViewport: boolean): void {
    this.song = song;
    if (!this.activeTrackId || !song.tracks.some((t) => t.id === this.activeTrackId)) {
      this.activeTrackId = song.tracks[0]?.id ?? null;
    }

    const validIds = new Set<string>();
    for (const t of song.tracks) {
      for (const n of t.notes) validIds.add(n.id);
    }
    for (const id of Array.from(this.selectedNoteIds)) {
      if (!validIds.has(id)) this.selectedNoteIds.delete(id);
    }
    this.callbacks.onSelectionChange(this.selectedNoteIds.size);

    if (!preserveViewport) {
      this.fitView();
    }
  }

  public setActiveTrack(trackId: string): void {
    this.activeTrackId = trackId;
    this.centerVerticallyOnTrack(trackId);
  }

  public getActiveTrack(): MidiTrack | null {
    if (!this.song) return null;
    return this.song.tracks.find((t) => t.id === this.activeTrackId) ?? this.song.tracks[0] ?? null;
  }

  public getSelectedNoteIds(): Set<string> {
    return this.selectedNoteIds;
  }

  public resize(): void {
    this.dpr = window.devicePixelRatio || 1;

    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      this.width = Math.floor(rect.width);
      this.height = Math.floor(rect.height);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      this.canvas.style.width = `${this.width}px`;
      this.canvas.style.height = `${this.height}px`;
    }

    const vRect = this.velocityCanvas.parentElement?.getBoundingClientRect();
    if (vRect && vRect.width > 0 && vRect.height > 0) {
      this.velWidth = Math.floor(vRect.width);
      this.velHeight = Math.floor(vRect.height);
      this.velocityCanvas.width = Math.floor(this.velWidth * this.dpr);
      this.velocityCanvas.height = Math.floor(this.velHeight * this.dpr);
      this.velocityCanvas.style.width = `${this.velWidth}px`;
      this.velocityCanvas.style.height = `${this.velHeight}px`;
    }

    const mpRect = this.minimapCanvas.parentElement?.getBoundingClientRect();
    if (mpRect && mpRect.width > 0 && mpRect.height > 0) {
      this.mapWidth = Math.floor(mpRect.width);
      this.mapHeight = Math.floor(mpRect.height);
      this.minimapCanvas.width = Math.floor(this.mapWidth * this.dpr);
      this.minimapCanvas.height = Math.floor(this.mapHeight * this.dpr);
      this.minimapCanvas.style.width = `${this.mapWidth}px`;
      this.minimapCanvas.style.height = `${this.mapHeight}px`;
    }

    this.clampScroll();
  }

  public zoomHorizontal(factor: number, anchorX?: number): void {
    const pivotX = anchorX ?? (this.pianoWidth + (this.width - this.pianoWidth) * 0.35);
    const pivotTick = this.xToTick(pivotX);
    this.pxPerTick = Math.max(0.025, Math.min(2.4, this.pxPerTick * factor));
    this.scrollTick = pivotTick - (pivotX - this.pianoWidth) / this.pxPerTick;
    this.clampScroll();
  }

  public zoomVertical(delta: number): void {
    const centerPitch = this.yToMidi(this.rulerHeight + (this.height - this.rulerHeight) / 2);
    this.rowHeight = Math.max(10, Math.min(30, this.rowHeight + delta));
    const gridH = this.height - this.rulerHeight;
    this.scrollY = (127 - centerPitch) * this.rowHeight - gridH / 2;
    this.clampScroll();
  }

  public fitView(): void {
    if (!this.song) return;
    const gridW = Math.max(200, this.width - this.pianoWidth);
    const spanTicks = Math.max(this.song.ppq * 8, this.song.totalTicks + this.song.ppq * 2);
    this.pxPerTick = Math.max(0.03, Math.min(0.45, (gridW * 0.94) / spanTicks));
    this.scrollTick = 0;
    this.centerVerticallyOnNotes();
  }

  private centerVerticallyOnNotes(): void {
    if (!this.song) return;
    let minMidi = 127;
    let maxMidi = 0;
    let count = 0;
    for (const t of this.song.tracks) {
      for (const n of t.notes) {
        if (n.midi < minMidi) minMidi = n.midi;
        if (n.midi > maxMidi) maxMidi = n.midi;
        count++;
      }
    }
    const centerMidi = count > 0 ? (minMidi + maxMidi) / 2 : 60;
    const gridH = Math.max(100, this.height - this.rulerHeight);
    this.scrollY = (127 - centerMidi) * this.rowHeight - gridH / 2;
    this.clampScroll();
  }

  private centerVerticallyOnTrack(trackId: string): void {
    if (!this.song) return;
    const track = this.song.tracks.find((t) => t.id === trackId);
    if (!track || track.notes.length === 0) return;
    let minMidi = 127;
    let maxMidi = 0;
    for (const n of track.notes) {
      if (n.midi < minMidi) minMidi = n.midi;
      if (n.midi > maxMidi) maxMidi = n.midi;
    }
    const centerMidi = (minMidi + maxMidi) / 2;
    const gridH = Math.max(100, this.height - this.rulerHeight);
    this.scrollY = (127 - centerMidi) * this.rowHeight - gridH / 2;
    this.clampScroll();
  }

  public selectAllInActiveTrack(): void {
    const track = this.getActiveTrack();
    if (!track) return;
    this.selectedNoteIds.clear();
    for (const n of track.notes) {
      this.selectedNoteIds.add(n.id);
    }
    this.callbacks.onSelectionChange(this.selectedNoteIds.size);
  }

  public deleteSelectedNotes(): void {
    if (!this.song || this.selectedNoteIds.size === 0) return;
    let removed = 0;
    for (const track of this.song.tracks) {
      const before = track.notes.length;
      track.notes = track.notes.filter((n) => !this.selectedNoteIds.has(n.id));
      removed += before - track.notes.length;
    }
    if (removed > 0) {
      this.selectedNoteIds.clear();
      this.callbacks.onSelectionChange(0);
      this.callbacks.onCommitEdit(`Delete ${removed} note${removed > 1 ? 's' : ''}`);
    }
  }

  public transposeSelected(semitones: number): void {
    if (!this.song || this.selectedNoteIds.size === 0) return;
    let changed = false;
    let previewMidi: number | null = null;
    let previewTrack: MidiTrack | null = null;

    for (const track of this.song.tracks) {
      for (const n of track.notes) {
        if (this.selectedNoteIds.has(n.id)) {
          const next = Math.max(0, Math.min(127, n.midi + semitones));
          if (next !== n.midi) {
            n.midi = next;
            changed = true;
            previewMidi = next;
            previewTrack = track;
          }
        }
      }
    }

    if (changed) {
      if (previewMidi !== null && previewTrack) {
        this.player.synth.previewNote(previewMidi, previewTrack.program, previewTrack.isDrum, 90, 0.22);
      }
      this.callbacks.onCommitEdit(`Transpose ${semitones > 0 ? '+' : ''}${semitones} st`);
    }
  }

  public duplicateSelected(): void {
    if (!this.song || this.selectedNoteIds.size === 0) return;
    let minStart = Infinity;
    let maxEnd = 0;

    for (const track of this.song.tracks) {
      for (const n of track.notes) {
        if (this.selectedNoteIds.has(n.id)) {
          if (n.startTick < minStart) minStart = n.startTick;
          const end = n.startTick + n.durationTicks;
          if (end > maxEnd) maxEnd = end;
        }
      }
    }

    if (!Number.isFinite(minStart)) return;
    const offset = Math.max(this.getSnapTicks() || this.song.ppq / 2, maxEnd - minStart);
    const newSelection = new Set<string>();

    for (const track of this.song.tracks) {
      const clones: MidiNote[] = [];
      for (const n of track.notes) {
        if (this.selectedNoteIds.has(n.id)) {
          const copy: MidiNote = {
            ...n,
            id: nextId('n'),
            startTick: n.startTick + offset,
          };
          clones.push(copy);
          newSelection.add(copy.id);
        }
      }
      if (clones.length > 0) {
        track.notes.push(...clones);
        track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
      }
    }

    if (newSelection.size > 0) {
      this.selectedNoteIds = newSelection;
      this.callbacks.onSelectionChange(newSelection.size);
      this.callbacks.onCommitEdit(`Duplicate ${newSelection.size} note${newSelection.size > 1 ? 's' : ''}`);
    }
  }

  public copySelected(): number {
    if (!this.song || this.selectedNoteIds.size === 0) return 0;
    const picked: MidiNote[] = [];
    for (const track of this.song.tracks) {
      for (const n of track.notes) {
        if (this.selectedNoteIds.has(n.id)) picked.push(n);
      }
    }
    if (picked.length === 0) return 0;
    const minTick = Math.min(...picked.map((n) => n.startTick));
    this.clipboard = picked.map((n) => ({
      midi: n.midi,
      offsetTicks: n.startTick - minTick,
      durationTicks: n.durationTicks,
      velocity: n.velocity,
    }));
    return this.clipboard.length;
  }

  public pasteClipboardAtPlayhead(): number {
    const track = this.getActiveTrack();
    if (!this.song || !track || this.clipboard.length === 0) return 0;

    const anchor = this.snapTick(this.player.getCurrentTick(), false);
    const newSelection = new Set<string>();
    const created: MidiNote[] = [];

    for (const item of this.clipboard) {
      const note: MidiNote = {
        id: nextId('n'),
        midi: item.midi,
        startTick: Math.max(0, anchor + item.offsetTicks),
        durationTicks: item.durationTicks,
        velocity: item.velocity,
        channel: track.isDrum ? 9 : track.channel,
      };
      created.push(note);
      newSelection.add(note.id);
    }

    track.notes.push(...created);
    track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
    this.selectedNoteIds = newSelection;
    this.callbacks.onSelectionChange(newSelection.size);
    this.callbacks.onCommitEdit(`Paste ${created.length} note${created.length > 1 ? 's' : ''}`);
    return created.length;
  }

  public quantizeSelected(): number {
    if (!this.song) return 0;
    const step = this.getSnapTicks() || Math.round(this.song.ppq / 4);
    const hasSelection = this.selectedNoteIds.size > 0;
    const activeTrack = this.getActiveTrack();
    const targets = hasSelection ? this.song.tracks : activeTrack ? [activeTrack] : [];

    let changed = 0;
    for (const track of targets) {
      let trackModified = false;
      for (const n of track.notes) {
        if (hasSelection && !this.selectedNoteIds.has(n.id)) continue;
        const snapped = Math.max(0, Math.round(n.startTick / step) * step);
        if (snapped !== n.startTick) {
          n.startTick = snapped;
          changed++;
          trackModified = true;
        }
      }
      if (trackModified) {
        track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
      }
    }

    if (changed > 0) {
      this.callbacks.onCommitEdit(`Quantize ${changed} note${changed > 1 ? 's' : ''}`);
    }
    return changed;
  }

  private audition(midi: number, track: MidiTrack | null, velocity = 96, duration = 0.28): void {
    const isDrum = track?.isDrum ?? false;
    const pitch = isDrum ? midi : Math.max(0, Math.min(127, midi + this.player.transposeSemitones));
    this.player.synth.previewNote(pitch, track?.program ?? 0, isDrum, velocity, duration);
  }

  public render(): void {
    this.updateAutoFollow();
    const theme = this.getTheme();
    this.renderMinimapCanvas(theme);
    this.renderMainCanvas(theme);
    this.renderVelocityCanvas(theme);
  }

  private updateAutoFollow(): void {
    if (!this.followPlayhead || !this.player.getIsPlaying() || this.drag.kind !== 'none' || this.minimapDragging) {
      return;
    }
    const tick = this.player.getCurrentTick();
    const x = this.tickToX(tick);
    const rightBound = this.width - 72;
    const leftBound = this.pianoWidth + 24;
    if (x > rightBound || x < leftBound) {
      const gridW = this.width - this.pianoWidth;
      this.scrollTick = Math.max(0, tick - (gridW * 0.2) / this.pxPerTick);
    }
  }

  // ── Coordinate Helpers ──────────────────────────────────────────

  private tickToX(tick: number): number {
    return this.pianoWidth + (tick - this.scrollTick) * this.pxPerTick;
  }

  private xToTick(x: number): number {
    return Math.max(0, this.scrollTick + (x - this.pianoWidth) / this.pxPerTick);
  }

  private midiToY(midi: number): number {
    return this.rulerHeight + (127 - midi) * this.rowHeight - this.scrollY;
  }

  private yToMidi(y: number): number {
    const raw = 127 - Math.floor((y - this.rulerHeight + this.scrollY) / this.rowHeight);
    return Math.max(0, Math.min(127, raw));
  }

  private getSnapTicks(): number {
    if (!this.song || this.snapQuarterFraction <= 0) return 0;
    return Math.max(1, Math.round(this.song.ppq * this.snapQuarterFraction));
  }

  private snapTick(tick: number, free = false): number {
    if (free) return Math.max(0, Math.round(tick));
    const step = this.getSnapTicks();
    if (step <= 0) return Math.max(0, Math.round(tick));
    return Math.max(0, Math.round(tick / step) * step);
  }

  private snapTickFloor(tick: number, free = false): number {
    if (free) return Math.max(0, Math.round(tick));
    const step = this.getSnapTicks();
    if (step <= 0) return Math.max(0, Math.round(tick));
    return Math.max(0, Math.floor(tick / step) * step);
  }

  private clampScroll(): void {
    if (this.scrollTick < 0) this.scrollTick = 0;
    const maxScrollY = Math.max(0, this.totalPitches * this.rowHeight - (this.height - this.rulerHeight));
    this.scrollY = Math.max(0, Math.min(maxScrollY, this.scrollY));
  }

  private getMinimapSpanTicks(): number {
    if (!this.song) return 1920;
    const visibleEnd = this.xToTick(this.width);
    return Math.max(this.song.ppq * 8, this.song.totalTicks + this.song.ppq, visibleEnd);
  }

  // ── Hit Testing ─────────────────────────────────────────────────

  private hitTestNote(x: number, y: number): { track: MidiTrack; note: MidiNote; onResizeEdge: boolean } | null {
    if (!this.song || x < this.pianoWidth || y < this.rulerHeight) return null;

    const orderedTracks = [...this.song.tracks].sort((a, b) => {
      if (a.id === this.activeTrackId) return -1;
      if (b.id === this.activeTrackId) return 1;
      return 0;
    });

    for (const track of orderedTracks) {
      if (track.muted) continue;
      for (let i = track.notes.length - 1; i >= 0; i--) {
        const note = track.notes[i];
        const nx = this.tickToX(note.startTick);
        const nw = Math.max(5, note.durationTicks * this.pxPerTick);
        const ny = this.midiToY(note.midi);
        const nh = this.rowHeight;
        if (x >= nx - 1 && x <= nx + nw + 2 && y >= ny && y <= ny + nh) {
          const onResizeEdge = x >= nx + Math.max(4, nw - 7);
          return { track, note, onResizeEdge };
        }
      }
    }
    return null;
  }

  // ── Minimap Canvas Rendering ────────────────────────────────────

  private renderMinimapCanvas(theme: CanvasTheme): void {
    const ctx = this.mapCtx;
    if (this.mapHeight < 12) return;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = theme.minimapBg;
    ctx.fillRect(0, 0, this.mapWidth, this.mapHeight);

    // Left label gutter aligned with piano width
    ctx.fillStyle = theme.bgPanel;
    ctx.fillRect(0, 0, this.pianoWidth, this.mapHeight);
    ctx.strokeStyle = theme.borderStrong;
    ctx.beginPath();
    ctx.moveTo(this.pianoWidth + 0.5, 0);
    ctx.lineTo(this.pianoWidth + 0.5, this.mapHeight);
    ctx.stroke();

    ctx.fillStyle = theme.mutedText;
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Overview', this.pianoWidth / 2, this.mapHeight / 2);

    if (!this.song) {
      ctx.restore();
      return;
    }

    const areaX = this.pianoWidth;
    const areaW = Math.max(10, this.mapWidth - areaX);
    const spanTicks = this.getMinimapSpanTicks();

    // Find pitch bounds for crisp vertical fit
    let minMidi = 127;
    let maxMidi = 0;
    for (const t of this.song.tracks) {
      for (const n of t.notes) {
        if (n.midi < minMidi) minMidi = n.midi;
        if (n.midi > maxMidi) maxMidi = n.midi;
      }
    }
    if (minMidi >= maxMidi) {
      minMidi = 36;
      maxMidi = 84;
    }
    const pitchSpan = Math.max(12, maxMidi - minMidi + 6);
    const padY = 5;
    const drawH = Math.max(4, this.mapHeight - padY * 2 - 2);

    // Draw notes
    const anySolo = this.song.tracks.some((t) => t.solo);
    for (const track of this.song.tracks) {
      const audible = !track.muted && (!anySolo || track.solo);
      ctx.fillStyle = track.color;
      ctx.globalAlpha = !audible ? 0.18 : track.id === this.activeTrackId ? 0.92 : 0.48;
      for (const note of track.notes) {
        const nx = areaX + (note.startTick / spanTicks) * areaW;
        const nw = Math.max(1.5, (note.durationTicks / spanTicks) * areaW);
        const normY = Math.max(0, Math.min(1, 1 - (note.midi - minMidi + 3) / pitchSpan));
        const ny = padY + normY * drawH;
        ctx.fillRect(nx, ny, nw, 2);
      }
    }
    ctx.globalAlpha = 1;

    // Loop highlight on minimap
    if (this.player.loopEnabled && this.player.loopEndTick > this.player.loopStartTick) {
      const lx1 = areaX + (this.player.loopStartTick / spanTicks) * areaW;
      const lx2 = areaX + (this.player.loopEndTick / spanTicks) * areaW;
      ctx.fillStyle = theme.playhead;
      ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), 2.5);
    }

    // Current viewport lens
    const viewStartTick = this.xToTick(this.pianoWidth);
    const viewEndTick = this.xToTick(this.width);
    const vx1 = areaX + Math.max(0, viewStartTick / spanTicks) * areaW;
    const vx2 = areaX + Math.min(1, viewEndTick / spanTicks) * areaW;
    const vw = Math.max(14, vx2 - vx1);

    ctx.fillStyle = theme.minimapLens;
    ctx.fillRect(vx1, 1, vw, this.mapHeight - 2);
    ctx.strokeStyle = theme.minimapLensBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.floor(vx1) + 0.5, 1.5, Math.max(12, Math.floor(vw) - 1), this.mapHeight - 3);

    // Playhead line
    const playX = areaX + (this.player.getCurrentTick() / spanTicks) * areaW;
    ctx.strokeStyle = theme.playhead;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(Math.floor(playX) + 0.5, 0);
    ctx.lineTo(Math.floor(playX) + 0.5, this.mapHeight);
    ctx.stroke();

    ctx.restore();
  }

  // ── Main Canvas Rendering ───────────────────────────────────────

  private renderMainCanvas(theme: CanvasTheme): void {
    const ctx = this.mainCtx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = theme.bgRoot;
    ctx.fillRect(0, 0, this.width, this.height);

    const playheadTick = this.player.getCurrentTick();
    const activePitches = this.player.getActiveNotesAtTick(playheadTick);

    // 1. Grid Area
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.pianoWidth, this.rulerHeight, this.width - this.pianoWidth, this.height - this.rulerHeight);
    ctx.clip();

    this.drawGridRows(ctx, theme);
    this.drawGridColumns(ctx, theme);
    this.drawLoopOverlay(ctx, theme);
    this.drawNotes(ctx, theme, playheadTick);
    this.drawMarquee(ctx);
    this.drawPlayheadLine(ctx, theme, playheadTick);

    ctx.restore();

    // 2. Piano Keyboard Gutter
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, this.rulerHeight, this.pianoWidth, this.height - this.rulerHeight);
    ctx.clip();
    this.drawPianoKeys(ctx, theme, activePitches);
    ctx.restore();

    // 3. Top Time Ruler
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.pianoWidth, 0, this.width - this.pianoWidth, this.rulerHeight);
    ctx.clip();
    this.drawTimeRuler(ctx, theme);
    ctx.restore();

    // 4. Top-Left Corner Cap
    ctx.fillStyle = theme.bgPanel;
    ctx.fillRect(0, 0, this.pianoWidth, this.rulerHeight);
    ctx.strokeStyle = theme.borderStrong;
    ctx.beginPath();
    ctx.moveTo(this.pianoWidth + 0.5, 0);
    ctx.lineTo(this.pianoWidth + 0.5, this.height);
    ctx.moveTo(0, this.rulerHeight + 0.5);
    ctx.lineTo(this.width, this.rulerHeight + 0.5);
    ctx.stroke();

    const activeTrack = this.getActiveTrack();
    ctx.fillStyle = theme.mutedText;
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(activeTrack?.isDrum ? 'Drums' : 'Pitch', this.pianoWidth / 2, this.rulerHeight / 2);

    // 5. Playhead cap marker (drawn unclipped across the ruler seam so Bar 1 is crisp)
    const px = this.tickToX(playheadTick);
    if (px >= this.pianoWidth - 2 && px <= this.width + 6) {
      ctx.fillStyle = theme.playhead;
      ctx.beginPath();
      ctx.moveTo(px - 5.5, 7);
      ctx.lineTo(px + 5.5, 7);
      ctx.lineTo(px + 5.5, 15);
      ctx.lineTo(px, 23);
      ctx.lineTo(px - 5.5, 15);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  private drawGridRows(ctx: CanvasRenderingContext2D, theme: CanvasTheme): void {
    const topMidi = Math.min(127, this.yToMidi(this.rulerHeight) + 1);
    const botMidi = Math.max(0, this.yToMidi(this.height) - 1);

    for (let midi = botMidi; midi <= topMidi; midi++) {
      const y = this.midiToY(midi);
      const black = isBlackKey(midi);
      ctx.fillStyle = black ? theme.rowBlack : theme.rowWhite;
      ctx.fillRect(this.pianoWidth, y, this.width - this.pianoWidth, this.rowHeight);

      if (this.hoverMidi === midi) {
        ctx.fillStyle = theme.rowHoverOverlay;
        ctx.fillRect(this.pianoWidth, y, this.width - this.pianoWidth, this.rowHeight);
      }

      ctx.strokeStyle = midi % 12 === 0 ? theme.rowOctaveSep : theme.rowSep;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.pianoWidth, Math.floor(y + this.rowHeight) + 0.5);
      ctx.lineTo(this.width, Math.floor(y + this.rowHeight) + 0.5);
      ctx.stroke();
    }
  }

  private drawGridColumns(ctx: CanvasRenderingContext2D, theme: CanvasTheme): void {
    const tempoMap = this.player.getTempoMap();
    if (!tempoMap || !this.song) return;

    const minTick = this.xToTick(this.pianoWidth);
    const maxTick = this.xToTick(this.width);
    const bars = tempoMap.getBarsInRange(minTick, maxTick);
    const snapStep = this.getSnapTicks();

    for (const b of bars) {
      const barX = Math.floor(this.tickToX(b.tick)) + 0.5;
      const barW = b.ticksPerBar * this.pxPerTick;

      // Subtle alternating bar shading for musical bar legibility
      if (b.bar % 2 === 0) {
        ctx.fillStyle = theme.barAltOverlay;
        ctx.fillRect(barX, this.rulerHeight, barW, this.height - this.rulerHeight);
      }

      ctx.strokeStyle = theme.barLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(barX, this.rulerHeight);
      ctx.lineTo(barX, this.height);
      ctx.stroke();

      if (b.ticksPerBeat * this.pxPerTick >= 14) {
        ctx.strokeStyle = theme.beatLine;
        for (let beat = 1; beat < b.numerator; beat++) {
          const bx = Math.floor(this.tickToX(b.tick + beat * b.ticksPerBeat)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(bx, this.rulerHeight);
          ctx.lineTo(bx, this.height);
          ctx.stroke();
        }
      }

      if (snapStep > 0 && snapStep < b.ticksPerBeat && snapStep * this.pxPerTick >= 12) {
        ctx.strokeStyle = theme.subLine;
        for (let t = b.tick + snapStep; t < b.tick + b.ticksPerBar; t += snapStep) {
          if ((t - b.tick) % b.ticksPerBeat === 0) continue;
          const sx = Math.floor(this.tickToX(t)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(sx, this.rulerHeight);
          ctx.lineTo(sx, this.height);
          ctx.stroke();
        }
      }
    }
  }

  private drawLoopOverlay(ctx: CanvasRenderingContext2D, theme: CanvasTheme): void {
    if (!this.player.loopEnabled || this.player.loopEndTick <= this.player.loopStartTick) return;
    const x1 = this.tickToX(this.player.loopStartTick);
    const x2 = this.tickToX(this.player.loopEndTick);
    ctx.fillStyle = 'rgba(245, 166, 35, 0.06)';
    ctx.fillRect(x1, this.rulerHeight, x2 - x1, this.height - this.rulerHeight);

    ctx.strokeStyle = theme.playhead;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.floor(x1) + 0.5, this.rulerHeight);
    ctx.lineTo(Math.floor(x1) + 0.5, this.height);
    ctx.moveTo(Math.floor(x2) + 0.5, this.rulerHeight);
    ctx.lineTo(Math.floor(x2) + 0.5, this.height);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawNotes(ctx: CanvasRenderingContext2D, theme: CanvasTheme, playheadTick: number): void {
    if (!this.song) return;
    const minTick = this.xToTick(this.pianoWidth) - 200;
    const maxTick = this.xToTick(this.width) + 200;
    const playing = this.player.getIsPlaying();
    const anySolo = this.song.tracks.some((t) => t.solo);

    const tracks = [...this.song.tracks].sort((a, b) => {
      if (a.id === this.activeTrackId) return 1;
      if (b.id === this.activeTrackId) return -1;
      return 0;
    });

    for (const track of tracks) {
      const isActiveTrack = track.id === this.activeTrackId;
      const audible = !track.muted && (!anySolo || track.solo);
      const baseAlpha = !audible ? 0.16 : isActiveTrack ? 0.96 : 0.36;

      for (const note of track.notes) {
        if (note.startTick + note.durationTicks < minTick) continue;
        if (note.startTick > maxTick) break;

        const y = this.midiToY(note.midi);
        if (y + this.rowHeight < this.rulerHeight || y > this.height) continue;

        const x = this.tickToX(note.startTick);
        const w = Math.max(4, note.durationTicks * this.pxPerTick);
        const h = Math.max(5, this.rowHeight - 2);
        const ny = y + 1;
        const rad = Math.min(3.5, h / 3);

        const isSelected = this.selectedNoteIds.has(note.id);
        const isPlayingNote =
          playing && audible && note.startTick <= playheadTick && note.startTick + note.durationTicks > playheadTick;
        const isHovered = note.id === this.hoverNoteId;

        const velNorm = Math.max(0.08, Math.min(1, note.velocity / 127));
        ctx.save();
        ctx.globalAlpha = isSelected || isPlayingNote ? 1 : baseAlpha * (0.58 + velNorm * 0.42);

        // Main rounded note pill
        this.roundRect(ctx, x, ny, w, h, rad);
        ctx.fillStyle = isPlayingNote ? '#fff3d4' : track.color;
        ctx.fill();

        // Crisp top specular highlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.fillRect(x + 1.5, ny + 0.5, Math.max(0, w - 3), 1.5);

        // Subtle inner velocity bar along bottom edge of active track notes
        const showVelStrip = isActiveTrack && w >= 10 && h >= 12 && !isPlayingNote;
        if (showVelStrip) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
          ctx.fillRect(x + 1.5, ny + h - 2.2, Math.max(0, w - 3), 1.5);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
          ctx.fillRect(x + 1.5, ny + h - 2.2, Math.max(0, (w - 3) * velNorm), 1.5);
        }

        // Selection / hover stroke
        if (isSelected) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = theme.selectionStroke;
          this.roundRect(ctx, x + 0.5, ny + 0.5, Math.max(2, w - 1), h - 1, rad);
          ctx.stroke();
        } else if (isHovered && isActiveTrack) {
          ctx.lineWidth = 1;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
          this.roundRect(ctx, x + 0.5, ny + 0.5, Math.max(2, w - 1), h - 1, rad);
          ctx.stroke();
        }

        // Pitch label inside wide notes
        if (w >= 28 && this.rowHeight >= 13 && (isActiveTrack || isSelected)) {
          ctx.globalAlpha = 0.92;
          ctx.fillStyle = '#0d1015';
          ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const label = track.isDrum
            ? (GM_DRUM_NAMES[note.midi]?.split(' ')[0] ?? midiToNoteName(note.midi))
            : midiToNoteName(note.midi);
          const textY = showVelStrip ? ny + (h - 2) / 2 : ny + h / 2;
          ctx.fillText(label, x + 4.5, textY, w - 8);
        }

        ctx.restore();
      }
    }
  }

  private drawMarquee(ctx: CanvasRenderingContext2D): void {
    if (this.drag.kind !== 'marquee') return;
    const x = Math.min(this.drag.startX, this.drag.currX);
    const y = Math.min(this.drag.startY, this.drag.currY);
    const w = Math.abs(this.drag.currX - this.drag.startX);
    const h = Math.abs(this.drag.currY - this.drag.startY);
    ctx.fillStyle = 'rgba(78, 168, 222, 0.16)';
    ctx.strokeStyle = 'rgba(78, 168, 222, 0.88)';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  }

  private drawPlayheadLine(ctx: CanvasRenderingContext2D, theme: CanvasTheme, playheadTick: number): void {
    const x = Math.floor(this.tickToX(playheadTick)) + 0.5;
    if (x < this.pianoWidth || x > this.width) return;
    ctx.strokeStyle = theme.playhead;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, this.rulerHeight);
    ctx.lineTo(x, this.height);
    ctx.stroke();
  }

  private drawPianoKeys(
    ctx: CanvasRenderingContext2D,
    theme: CanvasTheme,
    activePitches: Map<number, string>
  ): void {
    const topMidi = Math.min(127, this.yToMidi(this.rulerHeight) + 1);
    const botMidi = Math.max(0, this.yToMidi(this.height) - 1);
    const activeTrack = this.getActiveTrack();
    const isDrum = activeTrack?.isDrum ?? false;

    for (let midi = botMidi; midi <= topMidi; midi++) {
      const y = this.midiToY(midi);
      const black = isBlackKey(midi);
      const glowColor = activePitches.get(midi);
      const isHovered = this.hoverMidi === midi;

      if (isDrum) {
        const drumName = GM_DRUM_NAMES[midi];
        ctx.fillStyle = glowColor ? glowColor : drumName ? theme.drumNamedBg : theme.drumBg;
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);

        if (isHovered && !glowColor) {
          ctx.fillStyle = theme.rowHoverOverlay;
          ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);
        }

        ctx.strokeStyle = theme.rowSep;
        ctx.beginPath();
        ctx.moveTo(0, Math.floor(y + this.rowHeight) + 0.5);
        ctx.lineTo(this.pianoWidth, Math.floor(y + this.rowHeight) + 0.5);
        ctx.stroke();

        if (drumName && this.rowHeight >= 11) {
          ctx.fillStyle = glowColor ? '#101318' : theme.drumText;
          ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(drumName, this.pianoWidth - 6, y + this.rowHeight / 2, this.pianoWidth - 10);
        }
        continue;
      }

      // Melodic piano keys
      if (glowColor) {
        ctx.fillStyle = glowColor;
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);
      } else if (black) {
        ctx.fillStyle = theme.keyWhite;
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);

        const bkW = Math.round(this.pianoWidth * 0.62);
        ctx.fillStyle = theme.keyBlack;
        ctx.fillRect(0, y + 0.5, bkW, this.rowHeight - 1);
        // Subtle bevel highlight on black key tip
        ctx.fillStyle = theme.keyBlackHighlight;
        ctx.fillRect(bkW - 3, y + 1, 2, Math.max(1, this.rowHeight - 2));
      } else {
        ctx.fillStyle = theme.keyWhite;
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);
      }

      if (isHovered && !glowColor) {
        ctx.fillStyle = 'rgba(245, 166, 35, 0.22)';
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);
      }

      ctx.strokeStyle = midi % 12 === 0 ? 'rgba(0, 0, 0, 0.32)' : 'rgba(0, 0, 0, 0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.floor(y + this.rowHeight) + 0.5);
      ctx.lineTo(this.pianoWidth, Math.floor(y + this.rowHeight) + 0.5);
      ctx.stroke();

      if (midi % 12 === 0 || (this.rowHeight >= 22 && !black)) {
        ctx.fillStyle = glowColor ? '#101318' : theme.keyLabel;
        ctx.font = midi % 12 === 0
          ? '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
          : '500 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(midiToNoteName(midi), this.pianoWidth - 6, y + this.rowHeight / 2 + 0.5);
      }
    }
  }

  private drawTimeRuler(ctx: CanvasRenderingContext2D, theme: CanvasTheme): void {
    ctx.fillStyle = theme.bgPanel;
    ctx.fillRect(this.pianoWidth, 0, this.width - this.pianoWidth, this.rulerHeight);

    const tempoMap = this.player.getTempoMap();
    if (!tempoMap) return;

    // Loop bar along top 6px of ruler
    if (this.player.loopEndTick > this.player.loopStartTick) {
      const lx1 = this.tickToX(this.player.loopStartTick);
      const lx2 = this.tickToX(this.player.loopEndTick);
      ctx.fillStyle = this.player.loopEnabled ? theme.playhead : 'rgba(245, 166, 35, 0.25)';
      ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), 5);
    }

    const minTick = this.xToTick(this.pianoWidth);
    const maxTick = this.xToTick(this.width);
    const bars = tempoMap.getBarsInRange(minTick, maxTick);

    const approxBarPx = bars.length > 0 ? bars[0].ticksPerBar * this.pxPerTick : 80;
    const labelEvery = approxBarPx < 24 ? 4 : approxBarPx < 44 ? 2 : 1;

    ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const b of bars) {
      const x = Math.floor(this.tickToX(b.tick)) + 0.5;
      ctx.strokeStyle = theme.borderStrong;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 8);
      ctx.lineTo(x, this.rulerHeight);
      ctx.stroke();

      if ((b.bar - 1) % labelEvery === 0) {
        ctx.fillStyle = theme.rulerText;
        ctx.fillText(String(b.bar), x + 5, 19);
      }

      if (b.ticksPerBeat * this.pxPerTick >= 22) {
        ctx.strokeStyle = theme.beatLine;
        for (let beat = 1; beat < b.numerator; beat++) {
          const bx = Math.floor(this.tickToX(b.tick + beat * b.ticksPerBeat)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(bx, 22);
          ctx.lineTo(bx, this.rulerHeight);
          ctx.stroke();
        }
      }
    }
  }

  // ── Velocity Canvas Rendering ───────────────────────────────────

  private renderVelocityCanvas(theme: CanvasTheme): void {
    const ctx = this.velCtx;
    if (this.velHeight < 16) return;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = theme.bgRoot;
    ctx.fillRect(0, 0, this.velWidth, this.velHeight);

    // Left scale gutter aligned with piano keyboard
    ctx.fillStyle = theme.bgPanel;
    ctx.fillRect(0, 0, this.pianoWidth, this.velHeight);
    ctx.strokeStyle = theme.borderStrong;
    ctx.beginPath();
    ctx.moveTo(this.pianoWidth + 0.5, 0);
    ctx.lineTo(this.pianoWidth + 0.5, this.velHeight);
    ctx.stroke();

    ctx.fillStyle = theme.mutedText;
    ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    if (this.laneMode === 'velocity') {
      ctx.fillText('127', this.pianoWidth - 6, 10);
      ctx.fillText('64', this.pianoWidth - 6, this.velHeight / 2);
      ctx.fillText('0', this.pianoWidth - 6, this.velHeight - 8);
    } else if (this.laneMode === 'sustain') {
      ctx.fillText('ON', this.pianoWidth - 6, 12);
      ctx.fillText('64', this.pianoWidth - 6, this.velHeight / 2);
      ctx.fillText('OFF', this.pianoWidth - 6, this.velHeight - 9);
    } else {
      ctx.fillText('+2st', this.pianoWidth - 6, 10);
      ctx.fillText('0', this.pianoWidth - 6, this.velHeight / 2);
      ctx.fillText('-2st', this.pianoWidth - 6, this.velHeight - 8);
    }

    // Synced vertical bar lines & horizontal midpoint line
    const tempoMap = this.player.getTempoMap();
    if (tempoMap) {
      const minTick = this.xToTick(this.pianoWidth);
      const maxTick = this.xToTick(this.velWidth);
      const bars = tempoMap.getBarsInRange(minTick, maxTick);
      ctx.strokeStyle = theme.barLine;
      ctx.lineWidth = 1;
      for (const b of bars) {
        const bx = Math.floor(this.tickToX(b.tick)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(bx, this.velHeight);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = theme.beatLine;
    ctx.beginPath();
    ctx.moveTo(this.pianoWidth, Math.floor(this.velHeight / 2) + 0.5);
    ctx.lineTo(this.velWidth, Math.floor(this.velHeight / 2) + 0.5);
    ctx.stroke();

    const activeTrack = this.getActiveTrack();
    if (activeTrack) {
      const minTick = this.xToTick(this.pianoWidth) - 100;
      const maxTick = this.xToTick(this.velWidth) + 100;
      const padTop = 8;
      const padBot = 6;
      const usableH = Math.max(10, this.velHeight - padTop - padBot);

      ctx.save();
      ctx.beginPath();
      ctx.rect(this.pianoWidth, 0, this.velWidth - this.pianoWidth, this.velHeight);
      ctx.clip();

      if (this.laneMode === 'velocity') {
        for (const note of activeTrack.notes) {
          if (note.startTick < minTick) continue;
          if (note.startTick > maxTick) break;

          const x = Math.round(this.tickToX(note.startTick));
          const ratio = Math.max(0.02, Math.min(1, note.velocity / 127));
          const barH = ratio * usableH;
          const topY = this.velHeight - padBot - barH;
          const selected = this.selectedNoteIds.has(note.id);

          ctx.strokeStyle = selected ? theme.selectionStroke : activeTrack.color;
          ctx.globalAlpha = selected ? 1 : 0.82;
          ctx.lineWidth = selected ? 2.5 : 2;
          ctx.beginPath();
          ctx.moveTo(x + 0.5, this.velHeight - padBot);
          ctx.lineTo(x + 0.5, topY);
          ctx.stroke();

          ctx.fillStyle = selected ? theme.selectionStroke : activeTrack.color;
          ctx.beginPath();
          ctx.arc(x + 0.5, topY, selected ? 3.5 : 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (this.laneMode === 'sustain') {
        const sustains = activeTrack.controlChanges
          .filter((cc) => cc.controller === 64)
          .sort((a, b) => a.tick - b.tick);

        const yOff = this.velHeight - padBot;
        const yOn = padTop + 4;
        let currOn = false;
        let prevX = this.pianoWidth;

        for (const cc of sustains) {
          const x = this.tickToX(cc.tick);
          if (currOn && x > this.pianoWidth) {
            const rx = Math.max(this.pianoWidth, prevX);
            ctx.fillStyle = activeTrack.color;
            ctx.globalAlpha = 0.22;
            ctx.fillRect(rx, yOn, Math.max(0, x - rx), yOff - yOn);
            ctx.globalAlpha = 0.9;
            ctx.strokeStyle = activeTrack.color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(rx, yOn);
            ctx.lineTo(x, yOn);
            ctx.stroke();
          }
          currOn = cc.value >= 64;
          prevX = x;
        }
        if (currOn) {
          const rx = Math.max(this.pianoWidth, prevX);
          ctx.fillStyle = activeTrack.color;
          ctx.globalAlpha = 0.22;
          ctx.fillRect(rx, yOn, Math.max(0, this.velWidth - rx), yOff - yOn);
          ctx.globalAlpha = 0.9;
          ctx.strokeStyle = activeTrack.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(rx, yOn);
          ctx.lineTo(this.velWidth, yOn);
          ctx.stroke();
        }

        // Control dots
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = activeTrack.color;
        for (const cc of sustains) {
          const x = this.tickToX(cc.tick);
          if (x < this.pianoWidth - 6 || x > this.velWidth + 6) continue;
          const cy = cc.value >= 64 ? yOn : yOff;
          ctx.beginPath();
          ctx.arc(x, cy, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Pitch Bend curve (-8192 .. +8191)
        const bends = [...activeTrack.pitchBends].sort((a, b) => a.tick - b.tick);
        const midY = padTop + usableH / 2;
        const valToY = (v: number) => midY - (Math.max(-8192, Math.min(8191, v)) / 8192) * (usableH / 2);

        if (bends.length > 0) {
          ctx.beginPath();
          let started = false;
          let lastY = midY;
          for (const pb of bends) {
            const x = this.tickToX(pb.tick);
            const py = valToY(pb.value);
            if (!started) {
              ctx.moveTo(Math.min(this.pianoWidth, x), midY);
              ctx.lineTo(x, midY);
              ctx.lineTo(x, py);
              started = true;
            } else {
              ctx.lineTo(x, py);
            }
            lastY = py;
          }
          ctx.lineTo(this.velWidth, lastY);

          ctx.strokeStyle = activeTrack.color;
          ctx.globalAlpha = 0.92;
          ctx.lineWidth = 2;
          ctx.stroke();

          // Control dots
          ctx.fillStyle = activeTrack.color;
          for (const pb of bends) {
            const x = this.tickToX(pb.tick);
            if (x < this.pianoWidth - 6 || x > this.velWidth + 6) continue;
            ctx.beginPath();
            ctx.arc(x, valToY(pb.value), 3.3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      const px = Math.floor(this.tickToX(this.player.getCurrentTick())) + 0.5;
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = theme.playhead;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, this.velHeight);
      ctx.stroke();

      ctx.restore();
    }

    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  // ── Pointer & Wheel Events ──────────────────────────────────────

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvas.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.canvas.addEventListener('pointerleave', () => {
      if (this.drag.kind === 'none') {
        this.hoverNoteId = null;
        this.hoverMidi = null;
        this.callbacks.onHoverInfo(null);
      }
    });

    // Minimap navigation
    this.minimapCanvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.minimapDragging = true;
      this.applyMinimapPointer(e);
    });
    window.addEventListener('pointermove', (e) => {
      if (this.minimapDragging) {
        this.applyMinimapPointer(e);
      }
    });
    window.addEventListener('pointerup', () => {
      this.minimapDragging = false;
    });

    // Bottom controller lane editing (Velocity / Sustain CC64 / Pitch Bend)
    this.velocityCanvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.velocityDragging = true;
      this.velocityChanged = false;
      this.applyVelocityPointer(e);
    });
    this.velocityCanvas.addEventListener('dblclick', (e) => this.onLaneDoubleClick(e));
    window.addEventListener('pointermove', (e) => {
      if (this.velocityDragging) {
        this.applyVelocityPointer(e);
      }
    });
    window.addEventListener('pointerup', () => {
      if (this.velocityDragging) {
        this.velocityDragging = false;
        if (this.velocityChanged) {
          const label =
            this.laneMode === 'velocity'
              ? 'Adjust note velocities'
              : this.laneMode === 'sustain'
                ? 'Edit sustain pedal (CC64)'
                : 'Edit pitch bend';
          this.callbacks.onCommitEdit(label);
          this.velocityChanged = false;
        }
      }
    });
  }

  private applyMinimapPointer(e: PointerEvent): void {
    const { x } = this.getCanvasPos(e, this.minimapCanvas);
    if (x < this.pianoWidth) return;
    const areaW = Math.max(10, this.mapWidth - this.pianoWidth);
    const ratio = Math.max(0, Math.min(1, (x - this.pianoWidth) / areaW));
    const spanTicks = this.getMinimapSpanTicks();
    const targetCenterTick = ratio * spanTicks;
    const visibleTicks = (this.width - this.pianoWidth) / this.pxPerTick;
    this.scrollTick = Math.max(0, targetCenterTick - visibleTicks / 2);
    this.clampScroll();
  }

  private getCanvasPos(e: PointerEvent | MouseEvent, target: HTMLCanvasElement): { x: number; y: number } {
    const rect = target.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.song) return;
    const { x, y } = this.getCanvasPos(e, this.canvas);

    if (e.button === 1) {
      e.preventDefault();
      this.drag = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origScrollTick: this.scrollTick,
        origScrollY: this.scrollY,
      };
      return;
    }

    if (e.button !== 0) return;

    if (y < this.rulerHeight && x >= this.pianoWidth) {
      const tick = this.snapTick(this.xToTick(x), e.altKey);
      if (e.shiftKey || y <= 8) {
        this.player.loopEnabled = true;
        this.player.loopStartTick = tick;
        this.player.loopEndTick = tick;
        this.drag = { kind: 'loop', anchorTick: tick };
      } else {
        this.player.seekTick(this.xToTick(x));
        this.drag = { kind: 'scrub' };
      }
      return;
    }

    if (x < this.pianoWidth && y >= this.rulerHeight) {
      const midi = this.yToMidi(y);
      this.audition(midi, this.getActiveTrack(), 100, 0.35);
      this.drag = { kind: 'keyboard', lastMidi: midi };
      return;
    }

    if (x >= this.pianoWidth && y >= this.rulerHeight) {
      const hit = this.hitTestNote(x, y);

      if (this.tool === 'draw' && !hit) {
        const track = this.getActiveTrack();
        if (!track) return;
        const startTick = this.snapTickFloor(this.xToTick(x), e.altKey);
        const midi = this.yToMidi(y);
        const defaultDur = Math.max(this.getSnapTicks() || Math.round(this.song.ppq / 2), 60);
        const note: MidiNote = {
          id: nextId('n'),
          midi,
          startTick,
          durationTicks: defaultDur,
          velocity: 96,
          channel: track.isDrum ? 9 : track.channel,
        };
        track.notes.push(note);
        track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
        this.selectedNoteIds.clear();
        this.selectedNoteIds.add(note.id);
        this.callbacks.onSelectionChange(1);
        this.audition(midi, track, 96, 0.28);
        this.drag = { kind: 'draw', track, note, anchorTick: startTick };
        return;
      }

      if (hit) {
        if (this.activeTrackId !== hit.track.id) {
          this.activeTrackId = hit.track.id;
          this.callbacks.onActiveTrackChange(hit.track.id);
        }

        if (e.shiftKey) {
          if (this.selectedNoteIds.has(hit.note.id)) {
            this.selectedNoteIds.delete(hit.note.id);
          } else {
            this.selectedNoteIds.add(hit.note.id);
          }
          this.callbacks.onSelectionChange(this.selectedNoteIds.size);
        } else if (!this.selectedNoteIds.has(hit.note.id)) {
          this.selectedNoteIds.clear();
          this.selectedNoteIds.add(hit.note.id);
          this.callbacks.onSelectionChange(1);
        }

        if (hit.onResizeEdge) {
          const originals = new Map<string, { note: MidiNote; durationTicks: number }>();
          for (const t of this.song.tracks) {
            for (const n of t.notes) {
              if (this.selectedNoteIds.has(n.id)) {
                originals.set(n.id, { note: n, durationTicks: n.durationTicks });
              }
            }
          }
          this.drag = {
            kind: 'resize',
            anchorTick: this.xToTick(x),
            moved: false,
            originals,
          };
        } else {
          const originals = new Map<
            string,
            { trackId: string; note: MidiNote; startTick: number; midi: number }
          >();
          for (const t of this.song.tracks) {
            for (const n of t.notes) {
              if (this.selectedNoteIds.has(n.id)) {
                originals.set(n.id, {
                  trackId: t.id,
                  note: n,
                  startTick: n.startTick,
                  midi: n.midi,
                });
              }
            }
          }
          this.audition(hit.note.midi, hit.track, hit.note.velocity, 0.22);
          this.drag = {
            kind: 'move',
            anchorTick: this.xToTick(x),
            anchorMidi: this.yToMidi(y),
            moved: false,
            originals,
          };
        }
        return;
      }

      if (!e.shiftKey) {
        this.selectedNoteIds.clear();
        this.callbacks.onSelectionChange(0);
      }
      this.drag = {
        kind: 'marquee',
        startX: x,
        startY: y,
        currX: x,
        currY: y,
        additive: e.shiftKey,
      };
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.song) return;
    const { x, y } = this.getCanvasPos(e, this.canvas);

    if (this.drag.kind === 'none') {
      if (x >= 0 && x <= this.width && y >= this.rulerHeight && y <= this.height) {
        this.hoverMidi = this.yToMidi(y);
      } else {
        this.hoverMidi = null;
      }

      if (x >= this.pianoWidth && y >= this.rulerHeight && x <= this.width && y <= this.height) {
        const hit = this.hitTestNote(x, y);
        this.hoverNoteId = hit?.note.id ?? null;
        this.canvas.style.cursor = hit
          ? hit.onResizeEdge
            ? 'ew-resize'
            : 'grab'
          : this.tool === 'draw'
            ? 'crosshair'
            : 'default';

        this.callbacks.onHoverInfo({
          pitch: hit ? hit.note.midi : this.yToMidi(y),
          tick: hit ? hit.note.startTick : Math.round(this.xToTick(x)),
          velocity: hit?.note.velocity,
        });
      } else if (y < this.rulerHeight && x >= this.pianoWidth && y >= 0) {
        this.canvas.style.cursor = 'col-resize';
      } else if (x < this.pianoWidth && y >= this.rulerHeight && x >= 0) {
        this.canvas.style.cursor = 'pointer';
      } else {
        this.canvas.style.cursor = 'default';
      }
      return;
    }

    switch (this.drag.kind) {
      case 'scrub': {
        this.player.seekTick(this.xToTick(x));
        break;
      }
      case 'loop': {
        const t = this.snapTick(this.xToTick(x), e.altKey);
        this.player.loopStartTick = Math.min(this.drag.anchorTick, t);
        this.player.loopEndTick = Math.max(this.drag.anchorTick, t);
        break;
      }
      case 'keyboard': {
        const midi = this.yToMidi(y);
        this.hoverMidi = midi;
        if (midi !== this.drag.lastMidi) {
          this.drag.lastMidi = midi;
          this.audition(midi, this.getActiveTrack(), 95, 0.25);
        }
        break;
      }
      case 'pan': {
        const dx = e.clientX - this.drag.startX;
        const dy = e.clientY - this.drag.startY;
        this.scrollTick = this.drag.origScrollTick - dx / this.pxPerTick;
        this.scrollY = this.drag.origScrollY - dy;
        this.clampScroll();
        break;
      }
      case 'marquee': {
        this.drag.currX = x;
        this.drag.currY = y;
        const rx1 = Math.min(this.drag.startX, x);
        const rx2 = Math.max(this.drag.startX, x);
        const ry1 = Math.min(this.drag.startY, y);
        const ry2 = Math.max(this.drag.startY, y);

        if (!this.drag.additive) {
          this.selectedNoteIds.clear();
        }
        const activeTrack = this.getActiveTrack();
        const searchTracks = activeTrack ? [activeTrack] : this.song.tracks;
        for (const t of searchTracks) {
          for (const n of t.notes) {
            const nx = this.tickToX(n.startTick);
            const nw = Math.max(4, n.durationTicks * this.pxPerTick);
            const ny = this.midiToY(n.midi);
            const intersects = nx + nw >= rx1 && nx <= rx2 && ny + this.rowHeight >= ry1 && ny <= ry2;
            if (intersects) {
              this.selectedNoteIds.add(n.id);
            }
          }
        }
        this.callbacks.onSelectionChange(this.selectedNoteIds.size);
        break;
      }
      case 'move': {
        this.canvas.style.cursor = 'grabbing';
        const rawDeltaTicks = this.xToTick(x) - this.drag.anchorTick;
        const step = e.altKey ? 1 : this.getSnapTicks() || 1;
        const deltaTicks = Math.round(rawDeltaTicks / step) * step;
        const deltaMidi = this.yToMidi(y) - this.drag.anchorMidi;
        this.hoverMidi = this.yToMidi(y);

        let pitchChangedTo: { midi: number; trackId: string } | null = null;
        for (const orig of this.drag.originals.values()) {
          const nextStart = Math.max(0, orig.startTick + deltaTicks);
          const nextMidi = Math.max(0, Math.min(127, orig.midi + deltaMidi));
          if (orig.note.midi !== nextMidi) {
            pitchChangedTo = { midi: nextMidi, trackId: orig.trackId };
          }
          if (orig.note.startTick !== nextStart || orig.note.midi !== nextMidi) {
            orig.note.startTick = nextStart;
            orig.note.midi = nextMidi;
            this.drag.moved = true;
          }
        }

        if (pitchChangedTo) {
          const tr = this.song.tracks.find((t) => t.id === pitchChangedTo!.trackId) ?? null;
          this.audition(pitchChangedTo.midi, tr, 90, 0.16);
        }
        break;
      }
      case 'resize': {
        this.canvas.style.cursor = 'ew-resize';
        const rawDelta = this.xToTick(x) - this.drag.anchorTick;
        const step = e.altKey ? 1 : this.getSnapTicks() || 1;
        const minDur = Math.max(15, step);
        const deltaTicks = Math.round(rawDelta / step) * step;

        for (const orig of this.drag.originals.values()) {
          const nextDur = Math.max(minDur, orig.durationTicks + deltaTicks);
          if (orig.note.durationTicks !== nextDur) {
            orig.note.durationTicks = nextDur;
            this.lastDefaultDurationTicks = nextDur;
            this.drag.moved = true;
          }
        }
        break;
      }
      case 'draw': {
        const endTick = this.snapTick(this.xToTick(x), e.altKey);
        const minDur = Math.max(30, this.getSnapTicks() || 60);
        this.drag.note.durationTicks = Math.max(minDur, endTick - this.drag.anchorTick);
        this.lastDefaultDurationTicks = this.drag.note.durationTicks;
        break;
      }
    }
  }

  private onPointerUp(_e: PointerEvent): void {
    if (!this.song || this.drag.kind === 'none') return;
    const finished = this.drag;
    this.drag = { kind: 'none' };
    this.canvas.style.cursor = 'default';

    if (finished.kind === 'move' && finished.moved) {
      for (const t of this.song.tracks) {
        t.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
      }
      this.callbacks.onCommitEdit('Move notes');
    } else if (finished.kind === 'resize' && finished.moved) {
      this.callbacks.onCommitEdit('Resize notes');
    } else if (finished.kind === 'draw') {
      finished.track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
      this.callbacks.onCommitEdit('Add note');
    } else if (finished.kind === 'loop') {
      if (this.player.loopEndTick - this.player.loopStartTick < this.song.ppq / 2) {
        this.player.loopEnabled = false;
      }
    }
  }

  private onDoubleClick(e: MouseEvent): void {
    if (!this.song) return;
    const { x, y } = this.getCanvasPos(e, this.canvas);
    if (x < this.pianoWidth || y < this.rulerHeight) return;

    const hit = this.hitTestNote(x, y);
    if (hit) {
      hit.track.notes = hit.track.notes.filter((n) => n.id !== hit.note.id);
      this.selectedNoteIds.delete(hit.note.id);
      this.callbacks.onSelectionChange(this.selectedNoteIds.size);
      this.callbacks.onCommitEdit('Delete note');
      return;
    }

    const track = this.getActiveTrack();
    if (!track) return;
    const startTick = this.snapTickFloor(this.xToTick(x), e.altKey);
    const midi = this.yToMidi(y);
    const dur = Math.max(this.getSnapTicks() || 120, this.lastDefaultDurationTicks);
    const note: MidiNote = {
      id: nextId('n'),
      midi,
      startTick,
      durationTicks: dur,
      velocity: 96,
      channel: track.isDrum ? 9 : track.channel,
    };
    track.notes.push(note);
    track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
    this.selectedNoteIds.clear();
    this.selectedNoteIds.add(note.id);
    this.callbacks.onSelectionChange(1);
    this.audition(midi, track, 96, 0.25);
    this.callbacks.onCommitEdit('Add note');
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const { x } = this.getCanvasPos(e, this.canvas);

    if (e.ctrlKey || e.metaKey) {
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      this.zoomHorizontal(factor, x);
      return;
    }

    if (e.altKey) {
      this.zoomVertical(e.deltaY < 0 ? 2 : -2);
      return;
    }

    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.scrollTick += dx / this.pxPerTick;
    } else {
      this.scrollY += e.deltaY;
    }
    this.clampScroll();
  }

  private applyVelocityPointer(e: PointerEvent): void {
    const track = this.getActiveTrack();
    if (!track) return;
    const { x, y } = this.getCanvasPos(e, this.velocityCanvas);
    if (x < this.pianoWidth) return;

    const padTop = 8;
    const padBot = 6;
    const usableH = Math.max(10, this.velHeight - padTop - padBot);
    const ratio = Math.max(0, Math.min(1, 1 - (y - padTop) / usableH));

    if (this.laneMode === 'velocity') {
      const vel = Math.max(1, Math.min(127, Math.round(ratio * 127)));
      const tolerancePx = 10;
      const hasSelection = this.selectedNoteIds.size > 0;

      for (const note of track.notes) {
        if (hasSelection && !this.selectedNoteIds.has(note.id)) continue;
        const nx = this.tickToX(note.startTick);
        if (Math.abs(nx - x) <= tolerancePx) {
          if (note.velocity !== vel) {
            note.velocity = vel;
            this.velocityChanged = true;
          }
        }
      }
      return;
    }

    const tick = this.snapTick(this.xToTick(x), e.altKey);
    const ch = track.isDrum ? 9 : track.channel;

    if (this.laneMode === 'sustain') {
      const value = ratio >= 0.5 ? 127 : 0;
      const existing = track.controlChanges.find(
        (cc) => cc.controller === 64 && Math.abs(cc.tick - tick) <= Math.max(15, this.getSnapTicks() / 2)
      );
      if (existing) {
        if (existing.value !== value) {
          existing.value = value;
          this.velocityChanged = true;
        }
      } else {
        track.controlChanges.push({ tick, controller: 64, value, channel: ch });
        track.controlChanges.sort((a, b) => a.tick - b.tick);
        this.velocityChanged = true;
      }
      return;
    }

    // Pitch bend mode (-8192 .. +8191)
    let pbValue = Math.round((ratio * 2 - 1) * 8191);
    if (Math.abs(pbValue) < 420) pbValue = 0; // Gentle center detent
    const existing = track.pitchBends.find(
      (pb) => Math.abs(pb.tick - tick) <= Math.max(15, this.getSnapTicks() / 2)
    );
    if (existing) {
      if (existing.value !== pbValue) {
        existing.value = pbValue;
        this.velocityChanged = true;
      }
    } else {
      track.pitchBends.push({ tick, value: pbValue, channel: ch });
      track.pitchBends.sort((a, b) => a.tick - b.tick);
      this.velocityChanged = true;
    }
  }

  private onLaneDoubleClick(e: MouseEvent): void {
    const track = this.getActiveTrack();
    if (!track || this.laneMode === 'velocity') return;
    const { x } = this.getCanvasPos(e, this.velocityCanvas);
    if (x < this.pianoWidth) return;

    const tolPx = 12;
    if (this.laneMode === 'sustain') {
      const before = track.controlChanges.length;
      track.controlChanges = track.controlChanges.filter(
        (cc) => cc.controller !== 64 || Math.abs(this.tickToX(cc.tick) - x) > tolPx
      );
      if (track.controlChanges.length !== before) {
        this.callbacks.onCommitEdit('Remove sustain point');
      }
    } else {
      const before = track.pitchBends.length;
      track.pitchBends = track.pitchBends.filter(
        (pb) => Math.abs(this.tickToX(pb.tick) - x) > tolPx
      );
      if (track.pitchBends.length !== before) {
        this.callbacks.onCommitEdit('Remove pitch bend point');
      }
    }
  }
}
