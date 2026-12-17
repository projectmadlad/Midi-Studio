import { resolvePitchBendPoints, resolveSustainEndTick } from '../shared/audioUtils';
import { TempoMap } from '../shared/tempoMap';
import { MidiNote, MidiSong, MidiTrack } from '../shared/types';
import { WebAudioSynth } from './synth';

export { resolvePitchBendPoints, resolveSustainEndTick };

export interface ScheduledEvent {
  note: MidiNote;
  track: MidiTrack;
  startSec: number;
  durationSec: number;
  endTickEffective: number;
}

interface MetronomeBeat {
  tick: number;
  sec: number;
  isDownbeat: boolean;
}

export class MidiPlayer {
  private song: MidiSong | null = null;
  private tempoMap: TempoMap | null = null;
  private events: ScheduledEvent[] = [];
  private metronomeBeats: MetronomeBeat[] = [];

  private isPlaying = false;
  private speedMultiplier = 1.0;

  private songOffsetSec = 0;
  private playStartAudioTime = 0;
  private nextEventIdx = 0;
  private nextBeatIdx = 0;
  private schedulerTimer: number | null = null;

  public loopEnabled = false;
  public loopStartTick = 0;
  public loopEndTick = 0;
  public metronomeEnabled = false;
  public transposeSemitones = 0;

  private readonly lookaheadSec = 0.14;
  private readonly schedulerIntervalMs = 25;

  public onPlayStateChange?: (playing: boolean) => void;

  constructor(public readonly synth: WebAudioSynth) {}

  public setSong(song: MidiSong): void {
    const wasPlaying = this.isPlaying;
    const currentTick = this.getCurrentTick();

    this.song = song;
    this.tempoMap = TempoMap.fromSong(song);
    this.rebuildEvents();

    if (this.loopEndTick <= this.loopStartTick) {
      this.loopStartTick = 0;
      this.loopEndTick = Math.min(song.totalTicks, song.ppq * 16);
    }

    if (wasPlaying) {
      this.seekTick(currentTick);
    } else {
      this.songOffsetSec = this.tempoMap.tickToSeconds(Math.min(currentTick, song.totalTicks));
    }
  }

  public getTempoMap(): TempoMap | null {
    return this.tempoMap;
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public getSpeedMultiplier(): number {
    return this.speedMultiplier;
  }

  public setSpeedMultiplier(mult: number): void {
    const clamped = Math.max(0.25, Math.min(2.5, mult));
    if (this.isPlaying) {
      const currentSongSec = this.getCurrentSeconds();
      this.speedMultiplier = clamped;
      this.songOffsetSec = currentSongSec;
      this.playStartAudioTime = this.synth.ensureContext().currentTime;
      this.synth.stopAll();
      this.nextEventIdx = this.findEventIndexAt(currentSongSec);
      this.nextBeatIdx = this.findBeatIndexAt(currentSongSec);
    } else {
      this.speedMultiplier = clamped;
    }
  }

  public getTotalSeconds(): number {
    if (!this.song || !this.tempoMap) return 0;
    return this.tempoMap.tickToSeconds(this.song.totalTicks);
  }

  public getCurrentSeconds(): number {
    if (!this.song || !this.tempoMap) return 0;
    if (!this.isPlaying) {
      return this.songOffsetSec;
    }
    const ctx = this.synth.ensureContext();
    const elapsedAudio = Math.max(0, ctx.currentTime - this.playStartAudioTime);
    return this.songOffsetSec + elapsedAudio * this.speedMultiplier;
  }

  public getCurrentTick(): number {
    if (!this.tempoMap) return 0;
    return this.tempoMap.secondsToTick(this.getCurrentSeconds());
  }

  public play(): void {
    if (!this.song || !this.tempoMap || this.isPlaying) return;
    const ctx = this.synth.ensureContext();

    const totalSec = this.getTotalSeconds();
    if (this.songOffsetSec >= totalSec - 0.02) {
      this.songOffsetSec = this.loopEnabled
        ? this.tempoMap.tickToSeconds(this.loopStartTick)
        : 0;
    }

    this.isPlaying = true;
    this.playStartAudioTime = ctx.currentTime;
    this.nextEventIdx = this.findEventIndexAt(this.songOffsetSec);
    this.nextBeatIdx = this.findBeatIndexAt(this.songOffsetSec);
    this.onPlayStateChange?.(true);

    this.scheduleSlice();
    this.schedulerTimer = window.setInterval(() => this.scheduleSlice(), this.schedulerIntervalMs);
  }

  public pause(): void {
    if (!this.isPlaying) return;
    this.songOffsetSec = this.getCurrentSeconds();
    this.stopSchedulerOnly();
    this.synth.stopAll();
    this.onPlayStateChange?.(false);
  }

  public stop(): void {
    this.stopSchedulerOnly();
    this.synth.stopAll();
    this.songOffsetSec =
      this.loopEnabled && this.tempoMap
        ? this.tempoMap.tickToSeconds(this.loopStartTick)
        : 0;
    this.onPlayStateChange?.(false);
  }

  public togglePlay(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  public seekTick(tick: number): void {
    if (!this.song || !this.tempoMap) return;
    const clampedTick = Math.max(0, Math.min(this.song.totalTicks, tick));
    const sec = this.tempoMap.tickToSeconds(clampedTick);
    this.songOffsetSec = sec;

    if (this.isPlaying) {
      this.synth.stopAll();
      this.playStartAudioTime = this.synth.ensureContext().currentTime;
      this.nextEventIdx = this.findEventIndexAt(sec);
      this.nextBeatIdx = this.findBeatIndexAt(sec);
      this.scheduleSlice();
    }
  }

  public getActiveNotesAtTick(tick: number): Map<number, string> {
    const active = new Map<number, string>();
    if (!this.song || !this.isPlaying) return active;

    const anySolo = this.song.tracks.some((t) => t.solo);
    for (const track of this.song.tracks) {
      if (track.muted || (anySolo && !track.solo)) continue;
      for (const note of track.notes) {
        if (note.startTick <= tick && note.startTick + note.durationTicks > tick) {
          active.set(note.midi, track.color);
        } else if (note.startTick > tick) {
          break;
        }
      }
    }
    return active;
  }

  private stopSchedulerOnly(): void {
    this.isPlaying = false;
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private rebuildEvents(): void {
    if (!this.song || !this.tempoMap) {
      this.events = [];
      this.metronomeBeats = [];
      return;
    }

    const maxSustainTicks = this.song.ppq * 16;
    const list: ScheduledEvent[] = [];
    for (const track of this.song.tracks) {
      for (const note of track.notes) {
        const rawEndTick = note.startTick + note.durationTicks;
        const endTickEffective = track.isDrum
          ? rawEndTick
          : resolveSustainEndTick(track, rawEndTick, maxSustainTicks);
        const startSec = this.tempoMap.tickToSeconds(note.startTick);
        const endSec = this.tempoMap.tickToSeconds(endTickEffective);
        list.push({
          note,
          track,
          startSec,
          durationSec: Math.max(0.03, endSec - startSec),
          endTickEffective,
        });
      }
    }
    list.sort((a, b) => a.startSec - b.startSec);
    this.events = list;

    // Precompute metronome beat grid
    const bars = this.tempoMap.getBarsInRange(0, this.song.totalTicks);
    const beats: MetronomeBeat[] = [];
    for (const b of bars) {
      for (let i = 0; i < b.numerator; i++) {
        const t = b.tick + i * b.ticksPerBeat;
        if (t > this.song.totalTicks) break;
        beats.push({
          tick: t,
          sec: this.tempoMap.tickToSeconds(t),
          isDownbeat: i === 0,
        });
      }
    }
    this.metronomeBeats = beats;
  }

  private findEventIndexAt(songSec: number): number {
    let lo = 0;
    let hi = this.events.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.events[mid].startSec < songSec - 0.005) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  private findBeatIndexAt(songSec: number): number {
    let lo = 0;
    let hi = this.metronomeBeats.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.metronomeBeats[mid].sec < songSec - 0.005) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  private scheduleSlice(): void {
    if (!this.isPlaying || !this.song || !this.tempoMap) return;
    const ctx = this.synth.ensureContext();
    const nowAudio = ctx.currentTime;
    const currentSongSec = this.songOffsetSec + (nowAudio - this.playStartAudioTime) * this.speedMultiplier;
    const windowEndSongSec = currentSongSec + this.lookaheadSec * this.speedMultiplier;

    const loopActive = this.loopEnabled && this.loopEndTick > this.loopStartTick;
    const loopStartSec = loopActive ? this.tempoMap.tickToSeconds(this.loopStartTick) : 0;
    const loopEndSec = loopActive ? this.tempoMap.tickToSeconds(this.loopEndTick) : this.getTotalSeconds();
    const boundarySec = loopActive ? loopEndSec : this.getTotalSeconds();

    const anySolo = this.song.tracks.some((t) => t.solo);

    // Schedule metronome clicks
    while (this.nextBeatIdx < this.metronomeBeats.length) {
      const beat = this.metronomeBeats[this.nextBeatIdx];
      if (beat.sec > windowEndSongSec) break;
      if (loopActive && beat.sec >= loopEndSec) break;
      if (this.metronomeEnabled) {
        const audioTime = this.playStartAudioTime + (beat.sec - this.songOffsetSec) / this.speedMultiplier;
        this.synth.scheduleMetronomeClick(audioTime, beat.isDownbeat);
      }
      this.nextBeatIdx++;
    }

    // Schedule MIDI notes with Sustain + Pitch Bend + Global Transpose
    while (this.nextEventIdx < this.events.length) {
      const ev = this.events[this.nextEventIdx];
      if (ev.startSec > windowEndSongSec) break;
      if (loopActive && ev.startSec >= loopEndSec) break;

      const track = ev.track;
      const audible = !track.muted && (!anySolo || track.solo);
      if (audible) {
        const deltaSongSec = ev.startSec - this.songOffsetSec;
        const scheduleAudioTime = this.playStartAudioTime + deltaSongSec / this.speedMultiplier;
        const scaledDur = ev.durationSec / this.speedMultiplier;
        const midiPitch = track.isDrum
          ? ev.note.midi
          : Math.max(0, Math.min(127, ev.note.midi + this.transposeSemitones));
        const bends = resolvePitchBendPoints(
          track,
          ev.note.startTick,
          ev.endTickEffective,
          this.tempoMap,
          this.songOffsetSec,
          this.playStartAudioTime,
          this.speedMultiplier
        );
        this.synth.scheduleNote(
          midiPitch,
          ev.note.velocity,
          scheduleAudioTime,
          scaledDur,
          track.program,
          track.isDrum,
          track.volume,
          bends
        );
      }

      this.nextEventIdx++;
    }

    if (currentSongSec >= boundarySec) {
      if (loopActive) {
        this.songOffsetSec = loopStartSec;
        this.playStartAudioTime = nowAudio;
        this.nextEventIdx = this.findEventIndexAt(loopStartSec);
        this.nextBeatIdx = this.findBeatIndexAt(loopStartSec);
      } else {
        this.stop();
      }
    }
  }
}
