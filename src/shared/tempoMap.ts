import { MidiSong, TempoEvent, TimeSignatureEvent } from './types';

export interface TempoSegment {
  startTick: number;
  startSeconds: number;
  microsecondsPerBeat: number;
  bpm: number;
}

export class TempoMap {
  private readonly ppq: number;
  private readonly segments: TempoSegment[];
  private readonly timeSignatures: TimeSignatureEvent[];

  constructor(ppq: number, tempos: TempoEvent[], timeSignatures: TimeSignatureEvent[]) {
    this.ppq = Math.max(1, ppq);
    const sortedTempos = [...tempos].sort((a, b) => a.tick - b.tick);
    if (sortedTempos.length === 0 || sortedTempos[0].tick > 0) {
      sortedTempos.unshift({ tick: 0, microsecondsPerBeat: 500000, bpm: 120 });
    }

    // Deduplicate identical ticks (keep last tempo set at that tick)
    const deduped: TempoEvent[] = [];
    for (const t of sortedTempos) {
      if (deduped.length > 0 && deduped[deduped.length - 1].tick === t.tick) {
        deduped[deduped.length - 1] = t;
      } else {
        deduped.push(t);
      }
    }

    this.segments = [];
    let accSec = 0;
    for (let i = 0; i < deduped.length; i++) {
      const curr = deduped[i];
      if (i > 0) {
        const prev = deduped[i - 1];
        const dticks = curr.tick - prev.tick;
        accSec += (dticks / this.ppq) * (prev.microsecondsPerBeat / 1_000_000);
      }
      this.segments.push({
        startTick: curr.tick,
        startSeconds: accSec,
        microsecondsPerBeat: curr.microsecondsPerBeat,
        bpm: curr.bpm,
      });
    }

    const sortedTs = [...timeSignatures].sort((a, b) => a.tick - b.tick);
    if (sortedTs.length === 0 || sortedTs[0].tick > 0) {
      sortedTs.unshift({ tick: 0, numerator: 4, denominator: 4 });
    }
    this.timeSignatures = sortedTs;
  }

  static fromSong(song: MidiSong): TempoMap {
    return new TempoMap(song.ppq, song.tempos, song.timeSignatures);
  }

  tickToSeconds(tick: number): number {
    if (tick <= 0) return 0;
    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segments[mid].startTick <= tick) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    const seg = this.segments[lo];
    const dt = tick - seg.startTick;
    return seg.startSeconds + (dt / this.ppq) * (seg.microsecondsPerBeat / 1_000_000);
  }

  secondsToTick(seconds: number): number {
    if (seconds <= 0) return 0;
    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segments[mid].startSeconds <= seconds) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    const seg = this.segments[lo];
    const ds = seconds - seg.startSeconds;
    const secPerBeat = seg.microsecondsPerBeat / 1_000_000;
    return seg.startTick + (ds / secPerBeat) * this.ppq;
  }

  getBpmAtTick(tick: number): number {
    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segments[mid].startTick <= tick) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return this.segments[lo].bpm;
  }

  getTimeSignatureAtTick(tick: number): TimeSignatureEvent {
    let res = this.timeSignatures[0];
    for (const ts of this.timeSignatures) {
      if (ts.tick <= tick) {
        res = ts;
      } else {
        break;
      }
    }
    return res;
  }

  /**
   * Returns 1-based bar, 1-based beat, and 0-based remaining ticks for display.
   */
  tickToBarBeatTick(tick: number): { bar: number; beat: number; subTick: number; ts: TimeSignatureEvent } {
    const safeTick = Math.max(0, Math.floor(tick));
    let bar = 1;
    let cursorTick = 0;
    let currentTs = this.timeSignatures[0];

    for (let i = 0; i < this.timeSignatures.length; i++) {
      const ts = this.timeSignatures[i];
      const nextTick = i + 1 < this.timeSignatures.length ? this.timeSignatures[i + 1].tick : Infinity;
      currentTs = ts;
      const ticksPerBeat = (this.ppq * 4) / ts.denominator;
      const ticksPerBar = ticksPerBeat * ts.numerator;

      if (safeTick < nextTick) {
        const rel = safeTick - cursorTick;
        const barsPassed = Math.floor(rel / ticksPerBar);
        bar += barsPassed;
        const remInBar = rel - barsPassed * ticksPerBar;
        const beat = Math.floor(remInBar / ticksPerBeat) + 1;
        const subTick = Math.floor(remInBar % ticksPerBeat);
        return { bar, beat, subTick, ts: currentTs };
      } else {
        const span = nextTick - cursorTick;
        bar += Math.ceil(span / ticksPerBar);
        cursorTick = nextTick;
      }
    }

    return { bar, beat: 1, subTick: 0, ts: currentTs };
  }

  /**
   * Compute bar line tick positions in [minTick, maxTick] for rendering the ruler and grid.
   */
  getBarsInRange(minTick: number, maxTick: number): Array<{
    bar: number;
    tick: number;
    ticksPerBar: number;
    ticksPerBeat: number;
    numerator: number;
    denominator: number;
  }> {
    const result: Array<{
      bar: number;
      tick: number;
      ticksPerBar: number;
      ticksPerBeat: number;
      numerator: number;
      denominator: number;
    }> = [];

    let bar = 1;
    let cursorTick = 0;

    for (let i = 0; i < this.timeSignatures.length; i++) {
      const ts = this.timeSignatures[i];
      const nextTsTick = i + 1 < this.timeSignatures.length ? this.timeSignatures[i + 1].tick : maxTick + 1;
      const ticksPerBeat = Math.max(1, (this.ppq * 4) / ts.denominator);
      const ticksPerBar = Math.max(1, ticksPerBeat * ts.numerator);
      const regionEnd = Math.min(nextTsTick, maxTick + ticksPerBar);

      if (regionEnd < minTick) {
        const barsSkipped = Math.ceil((nextTsTick - cursorTick) / ticksPerBar);
        bar += barsSkipped;
        cursorTick = nextTsTick;
        continue;
      }

      // Fast-forward to first bar >= minTick - ticksPerBar
      if (cursorTick < minTick - ticksPerBar) {
        const skip = Math.floor((minTick - ticksPerBar - cursorTick) / ticksPerBar);
        if (skip > 0) {
          bar += skip;
          cursorTick += skip * ticksPerBar;
        }
      }

      while (cursorTick <= maxTick && cursorTick < nextTsTick) {
        if (cursorTick + ticksPerBar >= minTick) {
          result.push({
            bar,
            tick: cursorTick,
            ticksPerBar,
            ticksPerBeat,
            numerator: ts.numerator,
            denominator: ts.denominator,
          });
        }
        bar += 1;
        cursorTick += ticksPerBar;
      }

      if (cursorTick > maxTick) break;
      if (i + 1 < this.timeSignatures.length) {
        cursorTick = nextTsTick;
      }
    }

    return result;
  }
}

export function formatSeconds(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}
