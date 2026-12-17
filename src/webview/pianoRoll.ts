import { GM_DRUM_NAMES, isBlackKey, midiToNoteName } from '../shared/gmInstruments';
import { nextId } from '../shared/midiParser';
import { MidiNote, MidiSong, MidiTrack } from '../shared/types';
import { MidiPlayer } from './player';

export type EditorTool = 'select' | 'draw';

export interface PianoRollCallbacks {
  onCommitEdit: (label: string) => void;
  onHoverInfo: (info: { pitch: number; tick: number; velocity?: number } | null) => void;
  onSelectionChange: (count: number) => void;
  onActiveTrackChange: (trackId: string) => void;
}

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
  private readonly pianoWidth = 76;
  private readonly rulerHeight = 32;
  private readonly totalPitches = 128;

  private song: MidiSong | null = null;
  private activeTrackId: string | null = null;
  private selectedNoteIds = new Set<string>();

  public tool: EditorTool = 'select';
  /** Snap step as fraction of a quarter note: 1 = 1/4, 0.5 = 1/8, 0.25 = 1/16, 0.125 = 1/32, 0 = off */
  public snapQuarterFraction = 0.25;
  public followPlayhead = true;

  private pxPerTick = 0.22;
  private rowHeight = 16;
  private scrollTick = 0;
  private scrollY = 0;

  private drag: DragState = { kind: 'none' };
  private velocityDragging = false;
  private velocityChanged = false;
  private hoverNoteId: string | null = null;
  private lastDefaultDurationTicks = 240;

  private mainCtx: CanvasRenderingContext2D;
  private velCtx: CanvasRenderingContext2D;
  private width = 800;
  private height = 500;
  private velWidth = 800;
  private velHeight = 84;
  private dpr = window.devicePixelRatio || 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly velocityCanvas: HTMLCanvasElement,
    private readonly player: MidiPlayer,
    private readonly callbacks: PianoRollCallbacks
  ) {
    const mCtx = canvas.getContext('2d');
    const vCtx = velocityCanvas.getContext('2d');
    if (!mCtx || !vCtx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.mainCtx = mCtx;
    this.velCtx = vCtx;

    this.bindEvents();
    this.resize();
  }

  public setSong(song: MidiSong, preserveViewport: boolean): void {
    this.song = song;
    if (!this.activeTrackId || !song.tracks.some((t) => t.id === this.activeTrackId)) {
      this.activeTrackId = song.tracks[0]?.id ?? null;
    }

    // Prune stale selections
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

  public render(): void {
    this.updateAutoFollow();
    this.renderMainCanvas();
    this.renderVelocityCanvas();
  }

  private updateAutoFollow(): void {
    if (!this.followPlayhead || !this.player.getIsPlaying() || this.drag.kind !== 'none') return;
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

  // ── Hit Testing ─────────────────────────────────────────────────

  private hitTestNote(x: number, y: number): { track: MidiTrack; note: MidiNote; onResizeEdge: boolean } | null {
    if (!this.song || x < this.pianoWidth || y < this.rulerHeight) return null;

    // Prioritize active track first, then other visible tracks in reverse order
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

  // ── Main Canvas Rendering ───────────────────────────────────────

  private renderMainCanvas(): void {
    const ctx = this.mainCtx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Clear background
    ctx.fillStyle = '#14161a';
    ctx.fillRect(0, 0, this.width, this.height);

    const playheadTick = this.player.getCurrentTick();
    const activePitches = this.player.getActiveNotesAtTick(playheadTick);

    // 1. Grid Area
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.pianoWidth, this.rulerHeight, this.width - this.pianoWidth, this.height - this.rulerHeight);
    ctx.clip();

    this.drawGridRows(ctx);
    this.drawGridColumns(ctx);
    this.drawLoopOverlay(ctx);
    this.drawNotes(ctx, playheadTick);
    this.drawMarquee(ctx);
    this.drawPlayheadLine(ctx, playheadTick);

    ctx.restore();

    // 2. Piano Keyboard Gutter
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, this.rulerHeight, this.pianoWidth, this.height - this.rulerHeight);
    ctx.clip();
    this.drawPianoKeys(ctx, activePitches);
    ctx.restore();

    // 3. Top Time Ruler
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.pianoWidth, 0, this.width - this.pianoWidth, this.rulerHeight);
    ctx.clip();
    this.drawTimeRuler(ctx, playheadTick);
    ctx.restore();

    // 4. Top-Left Corner Cap
    ctx.fillStyle = '#1a1d23';
    ctx.fillRect(0, 0, this.pianoWidth, this.rulerHeight);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath();
    ctx.moveTo(this.pianoWidth + 0.5, 0);
    ctx.lineTo(this.pianoWidth + 0.5, this.height);
    ctx.moveTo(0, this.rulerHeight + 0.5);
    ctx.lineTo(this.width, this.rulerHeight + 0.5);
    ctx.stroke();

    const activeTrack = this.getActiveTrack();
    ctx.fillStyle = '#7e8798';
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(activeTrack?.isDrum ? 'DRUMS' : 'KEYS', this.pianoWidth / 2, this.rulerHeight / 2);

    ctx.restore();
  }

  private drawGridRows(ctx: CanvasRenderingContext2D): void {
    const topMidi = Math.min(127, this.yToMidi(this.rulerHeight) + 1);
    const botMidi = Math.max(0, this.yToMidi(this.height) - 1);

    for (let midi = botMidi; midi <= topMidi; midi++) {
      const y = this.midiToY(midi);
      const black = isBlackKey(midi);
      ctx.fillStyle = black ? '#121418' : '#181b21';
      ctx.fillRect(this.pianoWidth, y, this.width - this.pianoWidth, this.rowHeight);

      // Subtle row separator; brighter line below every C
      ctx.strokeStyle = midi % 12 === 0 ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.035)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.pianoWidth, Math.floor(y + this.rowHeight) + 0.5);
      ctx.lineTo(this.width, Math.floor(y + this.rowHeight) + 0.5);
      ctx.stroke();
    }
  }

  private drawGridColumns(ctx: CanvasRenderingContext2D): void {
    const tempoMap = this.player.getTempoMap();
    if (!tempoMap || !this.song) return;

    const minTick = this.xToTick(this.pianoWidth);
    const maxTick = this.xToTick(this.width);
    const bars = tempoMap.getBarsInRange(minTick, maxTick);
    const snapStep = this.getSnapTicks();

    for (const b of bars) {
      const barX = Math.floor(this.tickToX(b.tick)) + 0.5;
      // Bar line
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(barX, this.rulerHeight);
      ctx.lineTo(barX, this.height);
      ctx.stroke();

      // Beat lines
      if (b.ticksPerBeat * this.pxPerTick >= 14) {
        ctx.strokeStyle = 'rgba(255,255,255,0.055)';
        for (let beat = 1; beat < b.numerator; beat++) {
          const bx = Math.floor(this.tickToX(b.tick + beat * b.ticksPerBeat)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(bx, this.rulerHeight);
          ctx.lineTo(bx, this.height);
          ctx.stroke();
        }
      }

      // Snap subdivision lines
      if (snapStep > 0 && snapStep < b.ticksPerBeat && snapStep * this.pxPerTick >= 12) {
        ctx.strokeStyle = 'rgba(255,255,255,0.025)';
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

  private drawLoopOverlay(ctx: CanvasRenderingContext2D): void {
    if (!this.player.loopEnabled || this.player.loopEndTick <= this.player.loopStartTick) return;
    const x1 = this.tickToX(this.player.loopStartTick);
    const x2 = this.tickToX(this.player.loopEndTick);
    ctx.fillStyle = 'rgba(245, 166, 35, 0.055)';
    ctx.fillRect(x1, this.rulerHeight, x2 - x1, this.height - this.rulerHeight);

    ctx.strokeStyle = 'rgba(245, 166, 35, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.floor(x1) + 0.5, this.rulerHeight);
    ctx.lineTo(Math.floor(x1) + 0.5, this.height);
    ctx.moveTo(Math.floor(x2) + 0.5, this.rulerHeight);
    ctx.lineTo(Math.floor(x2) + 0.5, this.height);
    ctx.stroke();
  }

  private drawNotes(ctx: CanvasRenderingContext2D, playheadTick: number): void {
    if (!this.song) return;
    const minTick = this.xToTick(this.pianoWidth) - 200;
    const maxTick = this.xToTick(this.width) + 200;
    const playing = this.player.getIsPlaying();
    const anySolo = this.song.tracks.some((t) => t.solo);

    // Draw background tracks first, active track on top
    const tracks = [...this.song.tracks].sort((a, b) => {
      if (a.id === this.activeTrackId) return 1;
      if (b.id === this.activeTrackId) return -1;
      return 0;
    });

    for (const track of tracks) {
      const isActiveTrack = track.id === this.activeTrackId;
      const audible = !track.muted && (!anySolo || track.solo);
      const baseAlpha = !audible ? 0.18 : isActiveTrack ? 0.94 : 0.42;

      for (const note of track.notes) {
        if (note.startTick + note.durationTicks < minTick) continue;
        if (note.startTick > maxTick) break;

        const y = this.midiToY(note.midi);
        if (y + this.rowHeight < this.rulerHeight || y > this.height) continue;

        const x = this.tickToX(note.startTick);
        const w = Math.max(4, note.durationTicks * this.pxPerTick);
        const h = Math.max(4, this.rowHeight - 2);
        const ny = y + 1;

        const isSelected = this.selectedNoteIds.has(note.id);
        const isPlayingNote =
          playing && audible && note.startTick <= playheadTick && note.startTick + note.durationTicks > playheadTick;
        const isHovered = note.id === this.hoverNoteId;

        const velFactor = 0.55 + (note.velocity / 127) * 0.45;
        ctx.save();
        ctx.globalAlpha = isSelected || isPlayingNote ? 1 : baseAlpha * velFactor;

        // Note body
        this.roundRect(ctx, x, ny, w, h, Math.min(3, h / 3));
        ctx.fillStyle = isPlayingNote ? '#fff1d0' : track.color;
        ctx.fill();

        // Top highlight edge
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x + 1, ny, Math.max(0, w - 2), 1.5);

        // Selection or hover border
        if (isSelected) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#ffffff';
          this.roundRect(ctx, x + 0.5, ny + 0.5, Math.max(2, w - 1), h - 1, Math.min(3, h / 3));
          ctx.stroke();
        } else if (isHovered && isActiveTrack) {
          ctx.lineWidth = 1;
          ctx.strokeStyle = 'rgba(255,255,255,0.65)';
          this.roundRect(ctx, x + 0.5, ny + 0.5, Math.max(2, w - 1), h - 1, Math.min(3, h / 3));
          ctx.stroke();
        }

        // Pitch label inside wide notes
        if (w >= 30 && this.rowHeight >= 13 && (isActiveTrack || isSelected)) {
          ctx.globalAlpha = isPlayingNote ? 0.95 : 0.9;
          ctx.fillStyle = isPlayingNote ? '#14161a' : '#0f1216';
          ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const label = track.isDrum
            ? (GM_DRUM_NAMES[note.midi]?.split(' ')[0] ?? midiToNoteName(note.midi))
            : midiToNoteName(note.midi);
          ctx.fillText(label, x + 4, ny + h / 2 + 0.5, w - 7);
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
    ctx.strokeStyle = 'rgba(78, 168, 222, 0.85)';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  }

  private drawPlayheadLine(ctx: CanvasRenderingContext2D, playheadTick: number): void {
    const x = Math.floor(this.tickToX(playheadTick)) + 0.5;
    if (x < this.pianoWidth || x > this.width) return;
    ctx.strokeStyle = '#f5a623';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, this.rulerHeight);
    ctx.lineTo(x, this.height);
    ctx.stroke();
  }

  private drawPianoKeys(ctx: CanvasRenderingContext2D, activePitches: Map<number, string>): void {
    const topMidi = Math.min(127, this.yToMidi(this.rulerHeight) + 1);
    const botMidi = Math.max(0, this.yToMidi(this.height) - 1);
    const activeTrack = this.getActiveTrack();
    const isDrum = activeTrack?.isDrum ?? false;

    for (let midi = botMidi; midi <= topMidi; midi++) {
      const y = this.midiToY(midi);
      const black = isBlackKey(midi);
      const glowColor = activePitches.get(midi);

      if (isDrum) {
        const drumName = GM_DRUM_NAMES[midi];
        ctx.fillStyle = glowColor ? glowColor : drumName ? '#222630' : '#181a20';
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);

        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.moveTo(0, Math.floor(y + this.rowHeight) + 0.5);
        ctx.lineTo(this.pianoWidth, Math.floor(y + this.rowHeight) + 0.5);
        ctx.stroke();

        if (drumName && this.rowHeight >= 11) {
          ctx.fillStyle = glowColor ? '#121418' : '#b7becb';
          ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(drumName, this.pianoWidth - 5, y + this.rowHeight / 2, this.pianoWidth - 8);
        }
        continue;
      }

      // Melodic piano keys
      if (glowColor) {
        ctx.fillStyle = glowColor;
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);
      } else if (black) {
        ctx.fillStyle = '#e2dfd7';
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);
        ctx.fillStyle = '#20242c';
        ctx.fillRect(0, y + 0.5, this.pianoWidth * 0.64, this.rowHeight - 1);
      } else {
        ctx.fillStyle = '#ebe8e0';
        ctx.fillRect(0, y, this.pianoWidth, this.rowHeight);
      }

      // Divider
      ctx.strokeStyle = midi % 12 === 0 ? 'rgba(0,0,0,0.34)' : 'rgba(0,0,0,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.floor(y + this.rowHeight) + 0.5);
      ctx.lineTo(this.pianoWidth, Math.floor(y + this.rowHeight) + 0.5);
      ctx.stroke();

      // Label C notes (or all white keys if zoomed in vertically)
      if (midi % 12 === 0 || (this.rowHeight >= 22 && !black)) {
        ctx.fillStyle = glowColor ? '#111317' : '#4a505d';
        ctx.font = midi % 12 === 0
          ? '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
          : '500 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(midiToNoteName(midi), this.pianoWidth - 5, y + this.rowHeight / 2 + 0.5);
      }
    }
  }

  private drawTimeRuler(ctx: CanvasRenderingContext2D, playheadTick: number): void {
    ctx.fillStyle = '#1a1d23';
    ctx.fillRect(this.pianoWidth, 0, this.width - this.pianoWidth, this.rulerHeight);

    const tempoMap = this.player.getTempoMap();
    if (!tempoMap) return;

    // Loop bar along top 8px of ruler
    if (this.player.loopEndTick > this.player.loopStartTick) {
      const lx1 = this.tickToX(this.player.loopStartTick);
      const lx2 = this.tickToX(this.player.loopEndTick);
      ctx.fillStyle = this.player.loopEnabled ? 'rgba(245, 166, 35, 0.85)' : 'rgba(245, 166, 35, 0.25)';
      ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), 6);
    }

    const minTick = this.xToTick(this.pianoWidth);
    const maxTick = this.xToTick(this.width);
    const bars = tempoMap.getBarsInRange(minTick, maxTick);

    // Avoid overcrowded bar numbers when zoomed far out
    const approxBarPx = bars.length > 0 ? bars[0].ticksPerBar * this.pxPerTick : 80;
    const labelEvery = approxBarPx < 24 ? 4 : approxBarPx < 44 ? 2 : 1;

    ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const b of bars) {
      const x = Math.floor(this.tickToX(b.tick)) + 0.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 8);
      ctx.lineTo(x, this.rulerHeight);
      ctx.stroke();

      if ((b.bar - 1) % labelEvery === 0) {
        ctx.fillStyle = '#c2c8d4';
        ctx.fillText(String(b.bar), x + 4, 19);
      }

      if (b.ticksPerBeat * this.pxPerTick >= 22) {
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        for (let beat = 1; beat < b.numerator; beat++) {
          const bx = Math.floor(this.tickToX(b.tick + beat * b.ticksPerBeat)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(bx, 22);
          ctx.lineTo(bx, this.rulerHeight);
          ctx.stroke();
        }
      }
    }

    // Playhead cap triangle
    const px = this.tickToX(playheadTick);
    if (px >= this.pianoWidth - 8 && px <= this.width + 8) {
      ctx.fillStyle = '#f5a623';
      ctx.beginPath();
      ctx.moveTo(px - 6, 8);
      ctx.lineTo(px + 6, 8);
      ctx.lineTo(px + 6, 15);
      ctx.lineTo(px, 24);
      ctx.lineTo(px - 6, 15);
      ctx.closePath();
      ctx.fill();
    }
  }

  // ── Velocity Canvas Rendering ───────────────────────────────────

  private renderVelocityCanvas(): void {
    const ctx = this.velCtx;
    if (this.velHeight < 16) return;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = '#131519';
    ctx.fillRect(0, 0, this.velWidth, this.velHeight);

    // Left scale gutter aligned with piano keyboard
    ctx.fillStyle = '#181b21';
    ctx.fillRect(0, 0, this.pianoWidth, this.velHeight);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath();
    ctx.moveTo(this.pianoWidth + 0.5, 0);
    ctx.lineTo(this.pianoWidth + 0.5, this.velHeight);
    ctx.stroke();

    ctx.fillStyle = '#677082';
    ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('127', this.pianoWidth - 6, 10);
    ctx.fillText('64', this.pianoWidth - 6, this.velHeight / 2);
    ctx.fillText('0', this.pianoWidth - 6, this.velHeight - 8);

    // Horizontal reference lines
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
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

      for (const note of activeTrack.notes) {
        if (note.startTick < minTick) continue;
        if (note.startTick > maxTick) break;

        const x = Math.round(this.tickToX(note.startTick));
        const ratio = Math.max(0.02, Math.min(1, note.velocity / 127));
        const barH = ratio * usableH;
        const topY = this.velHeight - padBot - barH;
        const selected = this.selectedNoteIds.has(note.id);

        ctx.strokeStyle = selected ? '#ffffff' : activeTrack.color;
        ctx.globalAlpha = selected ? 1 : 0.78;
        ctx.lineWidth = selected ? 2.5 : 2;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, this.velHeight - padBot);
        ctx.lineTo(x + 0.5, topY);
        ctx.stroke();

        ctx.fillStyle = selected ? '#ffffff' : activeTrack.color;
        ctx.beginPath();
        ctx.arc(x + 0.5, topY, selected ? 3.5 : 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Playhead line in velocity lane
      const px = Math.floor(this.tickToX(this.player.getCurrentTick())) + 0.5;
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = '#f5a623';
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
        this.callbacks.onHoverInfo(null);
      }
    });

    // Velocity editing
    this.velocityCanvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.velocityDragging = true;
      this.velocityChanged = false;
      this.applyVelocityPointer(e);
    });
    window.addEventListener('pointermove', (e) => {
      if (this.velocityDragging) {
        this.applyVelocityPointer(e);
      }
    });
    window.addEventListener('pointerup', () => {
      if (this.velocityDragging) {
        this.velocityDragging = false;
        if (this.velocityChanged) {
          this.callbacks.onCommitEdit('Adjust note velocities');
          this.velocityChanged = false;
        }
      }
    });
  }

  private getCanvasPos(e: PointerEvent | MouseEvent, target: HTMLCanvasElement): { x: number; y: number } {
    const rect = target.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.song) return;
    const { x, y } = this.getCanvasPos(e, this.canvas);

    // Middle-mouse pan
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

    // 1. Time Ruler click: scrub or Shift/top-band loop set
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

    // 2. Piano Keys click: audition pitch
    if (x < this.pianoWidth && y >= this.rulerHeight) {
      const midi = this.yToMidi(y);
      const track = this.getActiveTrack();
      this.player.synth.previewNote(midi, track?.program ?? 0, track?.isDrum ?? false, 100, 0.35);
      this.drag = { kind: 'keyboard', lastMidi: midi };
      return;
    }

    // 3. Grid interaction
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
        this.player.synth.previewNote(midi, track.program, track.isDrum, 96, 0.28);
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
          this.player.synth.previewNote(hit.note.midi, hit.track.program, hit.track.isDrum, hit.note.velocity, 0.22);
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

      // Empty grid in select mode -> Marquee selection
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

    // Hover feedback when idle
    if (this.drag.kind === 'none') {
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
        if (midi !== this.drag.lastMidi) {
          this.drag.lastMidi = midi;
          const track = this.getActiveTrack();
          this.player.synth.previewNote(midi, track?.program ?? 0, track?.isDrum ?? false, 95, 0.25);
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
          const tr = this.song.tracks.find((t) => t.id === pitchChangedTo!.trackId);
          this.player.synth.previewNote(pitchChangedTo.midi, tr?.program ?? 0, tr?.isDrum ?? false, 90, 0.16);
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
      if (this.player.loopEndTick - this.player.loopStartTick < (this.song.ppq / 2)) {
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
      // Double-click existing note deletes it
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
    this.player.synth.previewNote(midi, track.program, track.isDrum, 96, 0.25);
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
    const ratio = 1 - (y - padTop) / usableH;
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
  }
}
