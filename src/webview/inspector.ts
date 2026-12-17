import { GM_DRUM_NAMES, midiToNoteName } from '../shared/gmInstruments';
import { formatSeconds, TempoMap } from '../shared/tempoMap';
import { MidiSong } from '../shared/types';
import { ICONS } from './icons';

export type InspectorFilter = 'all' | 'notes' | 'cc' | 'bend' | 'meta';

interface InspectorRow {
  tick: number;
  barBeat: string;
  trackName: string;
  trackColor: string;
  kind: 'note' | 'cc' | 'bend' | 'meta';
  typeLabel: string;
  detail: string;
}

const CC_LABELS: Record<number, string> = {
  1: 'Mod Wheel',
  7: 'Volume',
  10: 'Pan',
  11: 'Expression',
  64: 'Sustain',
  91: 'Reverb',
  93: 'Chorus',
};

const KEY_SHARP_NAMES = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const KEY_FLAT_NAMES = ['C', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb'];
const MINOR_SHARP_NAMES = ['Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m'];
const MINOR_FLAT_NAMES = ['Am', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm'];

function formatKeySignature(ks?: MidiSong['keySignature']): string {
  if (!ks) return 'C major';
  const sf = Math.max(-7, Math.min(7, ks.sharpsFlats));
  if (ks.isMinor) {
    return sf >= 0 ? MINOR_SHARP_NAMES[sf] : MINOR_FLAT_NAMES[-sf];
  }
  return sf >= 0 ? `${KEY_SHARP_NAMES[sf]} maj` : `${KEY_FLAT_NAMES[-sf]} maj`;
}

export class MidiInspectorView {
  private filter: InspectorFilter = 'all';
  private song: MidiSong | null = null;
  private isOpen = false;

  private readonly summaryEl: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly filterButtons: HTMLButtonElement[];

  constructor(
    private readonly container: HTMLElement,
    private readonly onSeekTick: (tick: number) => void,
    private readonly onClose: () => void
  ) {
    this.container.innerHTML = `
      <div class="inspector-header">
        <span class="sidebar-title">MIDI Inspector <span id="inspector-count" class="sidebar-count">0</span></span>
        <button id="inspector-close" class="btn btn-icon btn-ghost btn-xs" aria-label="Close inspector" title="Close Inspector (I)">${ICONS.close}</button>
      </div>
      <div id="inspector-summary" class="inspector-summary"></div>
      <div class="inspector-filters" role="tablist" aria-label="Filter MIDI events">
        <button data-filter="all" class="active" role="tab">All</button>
        <button data-filter="notes" role="tab">Notes</button>
        <button data-filter="cc" role="tab">CC</button>
        <button data-filter="bend" role="tab">Bend</button>
        <button data-filter="meta" role="tab">Meta</button>
      </div>
      <div class="inspector-table-head">
        <span>Pos</span>
        <span>Type</span>
        <span>Event</span>
      </div>
      <div id="inspector-list" class="inspector-list"></div>
    `;

    this.summaryEl = this.container.querySelector('#inspector-summary')!;
    this.listEl = this.container.querySelector('#inspector-list')!;
    this.countEl = this.container.querySelector('#inspector-count')!;
    this.filterButtons = Array.from(
      this.container.querySelectorAll<HTMLButtonElement>('.inspector-filters button')
    );

    this.container.querySelector('#inspector-close')!.addEventListener('click', () => {
      this.setOpen(false);
      this.onClose();
    });

    for (const btn of this.filterButtons) {
      btn.addEventListener('click', () => {
        this.filter = (btn.dataset.filter as InspectorFilter) || 'all';
        for (const b of this.filterButtons) {
          b.classList.toggle('active', b === btn);
        }
        this.render();
      });
    }
  }

  public setOpen(open: boolean): void {
    this.isOpen = open;
    this.container.classList.toggle('collapsed', !open);
    if (open) {
      this.render();
    }
  }

  public getIsOpen(): boolean {
    return this.isOpen;
  }

  public setSong(song: MidiSong): void {
    this.song = song;
    if (this.isOpen) {
      this.render();
    }
  }

  public render(): void {
    if (!this.song) return;
    const tempoMap = TempoMap.fromSong(this.song);
    const totalSec = tempoMap.tickToSeconds(this.song.totalTicks);
    const ts = this.song.timeSignatures[0] ?? { numerator: 4, denominator: 4 };
    const bpm = Math.round(this.song.tempos[0]?.bpm ?? 120);

    this.summaryEl.innerHTML = `
      <div class="meta-cell"><span class="meta-k">Length</span><span class="meta-v">${formatSeconds(totalSec)}</span></div>
      <div class="meta-cell"><span class="meta-k">Tempo</span><span class="meta-v">${bpm} BPM</span></div>
      <div class="meta-cell"><span class="meta-k">Meter</span><span class="meta-v">${ts.numerator}/${ts.denominator}</span></div>
      <div class="meta-cell"><span class="meta-k">Key</span><span class="meta-v">${formatKeySignature(this.song.keySignature)}</span></div>
    `;

    const rows: InspectorRow[] = [];
    const fmtPos = (tick: number) => {
      const bbt = tempoMap.tickToBarBeatTick(tick);
      return `${bbt.bar}:${bbt.beat}`;
    };

    if (this.filter === 'all' || this.filter === 'meta') {
      for (const t of this.song.tempos) {
        rows.push({
          tick: t.tick,
          barBeat: fmtPos(t.tick),
          trackName: 'Tempo',
          trackColor: '#f5a623',
          kind: 'meta',
          typeLabel: 'Tempo',
          detail: `${Math.round(t.bpm)} BPM`,
        });
      }
      for (const sig of this.song.timeSignatures) {
        rows.push({
          tick: sig.tick,
          barBeat: fmtPos(sig.tick),
          trackName: 'Meter',
          trackColor: '#f5a623',
          kind: 'meta',
          typeLabel: 'TimeSig',
          detail: `${sig.numerator}/${sig.denominator}`,
        });
      }
    }

    for (const track of this.song.tracks) {
      if (this.filter === 'all' || this.filter === 'notes') {
        for (const n of track.notes) {
          const pitch = track.isDrum
            ? (GM_DRUM_NAMES[n.midi] ?? midiToNoteName(n.midi))
            : midiToNoteName(n.midi);
          rows.push({
            tick: n.startTick,
            barBeat: fmtPos(n.startTick),
            trackName: track.name,
            trackColor: track.color,
            kind: 'note',
            typeLabel: 'Note',
            detail: `${pitch}  v${n.velocity}  d${n.durationTicks}`,
          });
        }
      }

      if (this.filter === 'all' || this.filter === 'cc') {
        for (const cc of track.controlChanges) {
          const label = CC_LABELS[cc.controller] ?? `CC${cc.controller}`;
          rows.push({
            tick: cc.tick,
            barBeat: fmtPos(cc.tick),
            trackName: track.name,
            trackColor: track.color,
            kind: 'cc',
            typeLabel: `CC ${cc.controller}`,
            detail: `${label} = ${cc.value}`,
          });
        }
      }

      if (this.filter === 'all' || this.filter === 'bend') {
        for (const pb of track.pitchBends) {
          const st = ((pb.value / 8192) * 2).toFixed(2);
          rows.push({
            tick: pb.tick,
            barBeat: fmtPos(pb.tick),
            trackName: track.name,
            trackColor: track.color,
            kind: 'bend',
            typeLabel: 'Bend',
            detail: `${pb.value >= 0 ? '+' : ''}${st} st (${pb.value})`,
          });
        }
      }
    }

    rows.sort((a, b) => a.tick - b.tick);
    this.countEl.textContent = String(rows.length);

    // Cap rendered DOM rows cleanly for large orchestral files
    const maxRender = 450;
    const slice = rows.slice(0, maxRender);
    const frag = document.createDocumentFragment();

    if (slice.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'inspector-empty';
      empty.textContent = 'No events match this filter.';
      frag.appendChild(empty);
    } else {
      for (const row of slice) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'inspector-row';
        el.title = `${row.trackName} @ tick ${row.tick} — click to jump`;
        el.innerHTML = `
          <span class="ins-pos"><span class="ins-dot" style="background:${row.trackColor}"></span>${row.barBeat}</span>
          <span class="ins-type ins-type-${row.kind}">${row.typeLabel}</span>
          <span class="ins-detail">${row.detail}</span>
        `;
        el.addEventListener('click', () => this.onSeekTick(row.tick));
        frag.appendChild(el);
      }

      if (rows.length > maxRender) {
        const more = document.createElement('div');
        more.className = 'inspector-empty';
        more.textContent = `Showing first ${maxRender} of ${rows.length} events.`;
        frag.appendChild(more);
      }
    }

    this.listEl.innerHTML = '';
    this.listEl.appendChild(frag);
  }
}
