import { PitchBendPoint } from '../shared/audioUtils';
import { getVoiceFamily, midiToFrequency, SynthVoiceFamily } from '../shared/gmInstruments';

export type { PitchBendPoint };

interface ActiveVoice {
  stopAt: number;
  kill: (now: number) => void;
}

export class WebAudioSynth {
  private ctx: BaseAudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private meterData: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(256 * 4));
  private activeVoices: ActiveVoice[] = [];
  private volume = 0.8;
  private readonly maxVoices = 64;
  private readonly offlineMode: boolean;

  constructor(existingContext?: BaseAudioContext) {
    this.offlineMode = Boolean(existingContext);
    if (existingContext) {
      this.initGraph(existingContext);
    }
  }

  private initGraph(ctx: BaseAudioContext): void {
    this.ctx = ctx;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.volume;

    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 0.88;

    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.18;

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createRoomImpulse(ctx, 1.15, 2.8);

    this.dryBus.connect(compressor);
    this.reverbSend.connect(convolver);
    convolver.connect(compressor);
    compressor.connect(this.masterGain);

    if (!this.offlineMode) {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.meterData = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
      this.masterGain.connect(this.analyser);
      this.analyser.connect(ctx.destination);
    } else {
      this.masterGain.connect(ctx.destination);
    }

    this.noiseBuffer = this.createNoiseBuffer(ctx, 1.5);
  }

  public ensureContext(): BaseAudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.initGraph(new AudioCtx());
    }

    if (!this.offlineMode && this.ctx && 'resume' in this.ctx && this.ctx.state === 'suspended') {
      void (this.ctx as AudioContext).resume();
    }

    return this.ctx!;
  }

  public get currentTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      if (this.offlineMode) {
        this.masterGain.gain.value = this.volume;
      } else {
        this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
      }
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public getPeakLevel(): number {
    if (!this.analyser || !this.ctx || this.ctx.state !== 'running') {
      return 0;
    }
    this.analyser.getFloatTimeDomainData(this.meterData);
    let peak = 0;
    for (let i = 0; i < this.meterData.length; i++) {
      const a = Math.abs(this.meterData[i]);
      if (a > peak) peak = a;
    }
    return Math.min(1, peak * 1.4);
  }

  public stopAll(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const v of this.activeVoices) {
      try {
        v.kill(now);
      } catch {
        // ignore already-stopped nodes
      }
    }
    this.activeVoices = [];
  }

  public previewNote(
    midi: number,
    program: number,
    isDrum: boolean,
    velocity = 96,
    duration = 0.35
  ): void {
    const ctx = this.ensureContext();
    const start = ctx.currentTime + 0.005;
    this.scheduleNote(midi, velocity, start, duration, program, isDrum, 0.85);
  }

  public scheduleMetronomeClick(startTime: number, isDownbeat: boolean): void {
    const ctx = this.ensureContext();
    if (!this.dryBus) return;
    const start = this.offlineMode ? Math.max(0, startTime) : Math.max(ctx.currentTime + 0.002, startTime);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isDownbeat ? 1560 : 1040, start);
    osc.frequency.exponentialRampToValueAtTime(isDownbeat ? 1100 : 780, start + 0.03);
    g.gain.setValueAtTime(isDownbeat ? 0.24 : 0.14, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.042);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(start);
    osc.stop(start + 0.05);
    if (!this.offlineMode) {
      this.registerSimpleVoice(g, [osc], start + 0.05);
    }
  }

  public scheduleNote(
    midi: number,
    velocity: number,
    startTime: number,
    durationSec: number,
    program: number,
    isDrum: boolean,
    trackVolume = 0.85,
    pitchBends?: PitchBendPoint[]
  ): void {
    const ctx = this.ensureContext();
    if (!this.dryBus || !this.reverbSend) return;

    const now = ctx.currentTime;
    const start = this.offlineMode ? Math.max(0, startTime) : Math.max(now + 0.002, startTime);
    const dur = Math.max(0.03, durationSec);
    const velNorm = Math.max(0.05, Math.min(1, velocity / 127));
    const gainScale = velNorm * Math.max(0, Math.min(1, trackVolume));
    if (gainScale <= 0.001) return;

    if (!this.offlineMode) {
      this.activeVoices = this.activeVoices.filter((v) => v.stopAt > now);
      while (this.activeVoices.length >= this.maxVoices) {
        const oldest = this.activeVoices.shift();
        oldest?.kill(now);
      }
    }

    const family = getVoiceFamily(program, isDrum);
    if (family === 'drum') {
      this.triggerDrum(ctx, midi, start, gainScale);
      return;
    }

    this.triggerMelodic(ctx, family, midi, start, dur, gainScale, pitchBends);
  }

  private triggerMelodic(
    ctx: BaseAudioContext,
    family: Exclude<SynthVoiceFamily, 'drum'>,
    midi: number,
    start: number,
    dur: number,
    gainScale: number,
    pitchBends?: PitchBendPoint[]
  ): void {
    const freq = midiToFrequency(midi);
    const voiceGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';

    const oscs: Array<{ osc: OscillatorNode; baseDetune: number }> = [];
    let attack = 0.008;
    let decay = 0.25;
    let sustain = 0.5;
    let release = 0.22;
    let peakGain = 0.24 * gainScale;
    let reverbMix = 0.22;

    switch (family) {
      case 'piano': {
        attack = 0.004;
        decay = 0.45;
        sustain = 0.22;
        release = 0.35;
        peakGain = 0.28 * gainScale;
        filter.frequency.setValueAtTime(Math.min(12000, freq * (3.5 + gainScale * 5)), start);
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(400, freq * 2.1),
          start + Math.min(dur + 0.3, 0.7)
        );
        filter.Q.value = 0.9;

        const o1 = ctx.createOscillator();
        o1.type = 'triangle';
        o1.frequency.setValueAtTime(freq, start);
        const o2 = ctx.createOscillator();
        o2.type = 'sawtooth';
        o2.frequency.setValueAtTime(freq, start);
        o2.detune.setValueAtTime(2.5, start);

        const o2Gain = ctx.createGain();
        o2Gain.gain.value = 0.28;
        o1.connect(filter);
        o2.connect(o2Gain);
        o2Gain.connect(filter);
        oscs.push({ osc: o1, baseDetune: 0 }, { osc: o2, baseDetune: 2.5 });
        break;
      }

      case 'epiano': {
        attack = 0.005;
        decay = 0.55;
        sustain = 0.3;
        release = 0.4;
        peakGain = 0.26 * gainScale;
        reverbMix = 0.3;
        filter.frequency.setValueAtTime(Math.min(10000, freq * 6), start);

        const carrier = ctx.createOscillator();
        carrier.type = 'sine';
        carrier.frequency.setValueAtTime(freq, start);

        const mod = ctx.createOscillator();
        mod.type = 'sine';
        mod.frequency.setValueAtTime(freq * 7, start);
        const modGain = ctx.createGain();
        modGain.gain.setValueAtTime(freq * 1.4 * gainScale, start);
        modGain.gain.exponentialRampToValueAtTime(1, start + 0.18);
        mod.connect(modGain);
        modGain.connect(carrier.frequency);

        const body = ctx.createOscillator();
        body.type = 'triangle';
        body.frequency.setValueAtTime(freq, start);
        const bodyGain = ctx.createGain();
        bodyGain.gain.value = 0.25;

        carrier.connect(filter);
        body.connect(bodyGain);
        bodyGain.connect(filter);
        oscs.push(
          { osc: carrier, baseDetune: 0 },
          { osc: mod, baseDetune: 0 },
          { osc: body, baseDetune: 0 }
        );
        break;
      }

      case 'chromatic': {
        attack = 0.003;
        decay = 0.38;
        sustain = 0.08;
        release = 0.35;
        peakGain = 0.26 * gainScale;
        reverbMix = 0.32;
        filter.frequency.setValueAtTime(Math.min(14000, freq * 8), start);

        const o1 = ctx.createOscillator();
        o1.type = 'sine';
        o1.frequency.setValueAtTime(freq, start);
        const o2 = ctx.createOscillator();
        o2.type = 'sine';
        o2.frequency.setValueAtTime(freq * 4, start);
        const o2Gain = ctx.createGain();
        o2Gain.gain.setValueAtTime(0.32, start);
        o2Gain.gain.exponentialRampToValueAtTime(0.01, start + 0.14);

        o1.connect(filter);
        o2.connect(o2Gain);
        o2Gain.connect(filter);
        oscs.push({ osc: o1, baseDetune: 0 }, { osc: o2, baseDetune: 0 });
        break;
      }

      case 'organ': {
        attack = 0.008;
        decay = 0.05;
        sustain = 0.85;
        release = 0.08;
        peakGain = 0.2 * gainScale;
        filter.frequency.setValueAtTime(Math.min(9000, freq * 7), start);

        const ratios = [1, 2, 3];
        const weights = [0.65, 0.35, 0.18];
        ratios.forEach((r, idx) => {
          const o = ctx.createOscillator();
          o.type = idx === 0 ? 'triangle' : 'sine';
          o.frequency.setValueAtTime(freq * r, start);
          const g = ctx.createGain();
          g.gain.value = weights[idx];
          o.connect(g);
          g.connect(filter);
          oscs.push({ osc: o, baseDetune: 0 });
        });
        break;
      }

      case 'guitar':
      case 'plucked': {
        attack = 0.003;
        decay = 0.32;
        sustain = 0.15;
        release = 0.24;
        peakGain = 0.25 * gainScale;
        filter.frequency.setValueAtTime(Math.min(9000, freq * (4 + gainScale * 4)), start);
        filter.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.4), start + 0.28);
        filter.Q.value = 1.4;

        const o1 = ctx.createOscillator();
        o1.type = 'sawtooth';
        o1.frequency.setValueAtTime(freq, start);
        const o2 = ctx.createOscillator();
        o2.type = 'triangle';
        o2.frequency.setValueAtTime(freq * 2, start);
        const o2Gain = ctx.createGain();
        o2Gain.gain.value = 0.2;

        o1.connect(filter);
        o2.connect(o2Gain);
        o2Gain.connect(filter);
        oscs.push({ osc: o1, baseDetune: 0 }, { osc: o2, baseDetune: 0 });
        break;
      }

      case 'bass': {
        attack = 0.005;
        decay = 0.2;
        sustain = 0.55;
        release = 0.14;
        peakGain = 0.34 * gainScale;
        reverbMix = 0.04;
        filter.frequency.setValueAtTime(Math.min(2800, freq * 6), start);
        filter.frequency.exponentialRampToValueAtTime(Math.max(140, freq * 2.2), start + 0.16);
        filter.Q.value = 2.0;

        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(freq, start);
        const saw = ctx.createOscillator();
        saw.type = 'sawtooth';
        saw.frequency.setValueAtTime(freq, start);
        const sawGain = ctx.createGain();
        sawGain.gain.value = 0.45;

        sub.connect(filter);
        saw.connect(sawGain);
        sawGain.connect(filter);
        oscs.push({ osc: sub, baseDetune: 0 }, { osc: saw, baseDetune: 0 });
        break;
      }

      case 'strings':
      case 'ensemble': {
        attack = Math.min(0.14, dur * 0.4);
        decay = 0.2;
        sustain = 0.78;
        release = 0.42;
        peakGain = 0.19 * gainScale;
        reverbMix = 0.36;
        filter.frequency.setValueAtTime(Math.min(5500, freq * 4.5), start);
        filter.Q.value = 0.7;

        const o1 = ctx.createOscillator();
        o1.type = 'sawtooth';
        o1.frequency.setValueAtTime(freq, start);
        o1.detune.setValueAtTime(-7, start);
        const o2 = ctx.createOscillator();
        o2.type = 'sawtooth';
        o2.frequency.setValueAtTime(freq, start);
        o2.detune.setValueAtTime(7, start);

        o1.connect(filter);
        o2.connect(filter);
        oscs.push({ osc: o1, baseDetune: -7 }, { osc: o2, baseDetune: 7 });
        break;
      }

      case 'brass': {
        attack = 0.035;
        decay = 0.15;
        sustain = 0.72;
        release = 0.18;
        peakGain = 0.22 * gainScale;
        reverbMix = 0.24;
        filter.frequency.setValueAtTime(Math.max(300, freq * 1.4), start);
        filter.frequency.exponentialRampToValueAtTime(Math.min(7000, freq * 5.2), start + 0.06);
        filter.Q.value = 1.8;

        const o1 = ctx.createOscillator();
        o1.type = 'sawtooth';
        o1.frequency.setValueAtTime(freq, start);
        const o2 = ctx.createOscillator();
        o2.type = 'sawtooth';
        o2.frequency.setValueAtTime(freq, start);
        o2.detune.setValueAtTime(4, start);

        o1.connect(filter);
        o2.connect(filter);
        oscs.push({ osc: o1, baseDetune: 0 }, { osc: o2, baseDetune: 4 });
        break;
      }

      case 'reed':
      case 'pipe': {
        attack = 0.025;
        decay = 0.12;
        sustain = 0.75;
        release = 0.16;
        peakGain = 0.22 * gainScale;
        reverbMix = 0.28;
        filter.frequency.setValueAtTime(
          Math.min(6000, freq * (family === 'pipe' ? 3 : 4.2)),
          start
        );

        const o1 = ctx.createOscillator();
        o1.type = family === 'pipe' ? 'triangle' : 'square';
        o1.frequency.setValueAtTime(freq, start);
        o1.connect(filter);
        oscs.push({ osc: o1, baseDetune: 0 });
        break;
      }

      case 'synthLead': {
        attack = 0.008;
        decay = 0.18;
        sustain = 0.65;
        release = 0.2;
        peakGain = 0.21 * gainScale;
        reverbMix = 0.25;
        filter.frequency.setValueAtTime(Math.min(11000, freq * 7), start);
        filter.frequency.exponentialRampToValueAtTime(Math.max(500, freq * 2.8), start + 0.22);
        filter.Q.value = 2.6;

        const o1 = ctx.createOscillator();
        o1.type = 'sawtooth';
        o1.frequency.setValueAtTime(freq, start);
        o1.detune.setValueAtTime(-5, start);
        const o2 = ctx.createOscillator();
        o2.type = 'square';
        o2.frequency.setValueAtTime(freq, start);
        o2.detune.setValueAtTime(5, start);
        const o2Gain = ctx.createGain();
        o2Gain.gain.value = 0.45;

        o1.connect(filter);
        o2.connect(o2Gain);
        o2Gain.connect(filter);
        oscs.push({ osc: o1, baseDetune: -5 }, { osc: o2, baseDetune: 5 });
        break;
      }

      case 'synthPad':
      case 'synthFx': {
        attack = Math.min(0.22, dur * 0.45);
        decay = 0.3;
        sustain = 0.7;
        release = 0.55;
        peakGain = 0.18 * gainScale;
        reverbMix = 0.42;
        filter.frequency.setValueAtTime(Math.min(4800, freq * 3.5), start);

        const o1 = ctx.createOscillator();
        o1.type = 'triangle';
        o1.frequency.setValueAtTime(freq, start);
        o1.detune.setValueAtTime(-8, start);
        const o2 = ctx.createOscillator();
        o2.type = 'sawtooth';
        o2.frequency.setValueAtTime(freq * (family === 'synthFx' ? 1.5 : 1), start);
        o2.detune.setValueAtTime(8, start);
        const o2Gain = ctx.createGain();
        o2Gain.gain.value = 0.35;

        o1.connect(filter);
        o2.connect(o2Gain);
        o2Gain.connect(filter);
        oscs.push({ osc: o1, baseDetune: -8 }, { osc: o2, baseDetune: 8 });
        break;
      }
    }

    // Apply Pitch Bend automation curves (in cents) to every oscillator
    if (pitchBends && pitchBends.length > 0) {
      for (const { osc, baseDetune } of oscs) {
        let initialized = false;
        for (const pt of pitchBends) {
          const t = Math.max(start, pt.time);
          if (!initialized) {
            osc.detune.setValueAtTime(baseDetune + pt.cents, t);
            initialized = true;
          } else {
            osc.detune.linearRampToValueAtTime(baseDetune + pt.cents, t);
          }
        }
      }
    }

    const noteEnd = start + dur;
    const stopAt = noteEnd + release + 0.04;

    voiceGain.gain.setValueAtTime(0.0001, start);
    voiceGain.gain.linearRampToValueAtTime(peakGain, start + attack);
    const sustainLevel = Math.max(0.0001, peakGain * sustain);
    voiceGain.gain.exponentialRampToValueAtTime(sustainLevel, start + attack + decay);
    voiceGain.gain.setValueAtTime(sustainLevel, Math.max(start + attack + decay, noteEnd));
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, noteEnd + release);

    const revGain = ctx.createGain();
    revGain.gain.value = reverbMix;

    filter.connect(voiceGain);
    voiceGain.connect(this.dryBus!);
    voiceGain.connect(revGain);
    revGain.connect(this.reverbSend!);

    for (const { osc } of oscs) {
      osc.start(start);
      osc.stop(stopAt);
    }

    if (!this.offlineMode) {
      this.activeVoices.push({
        stopAt,
        kill: (now) => {
          voiceGain.gain.cancelScheduledValues(now);
          voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), now);
          voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
          for (const { osc } of oscs) {
            try {
              osc.stop(now + 0.03);
            } catch {
              // already stopped
            }
          }
        },
      });
    }
  }

  private triggerDrum(ctx: BaseAudioContext, midi: number, start: number, gainScale: number): void {
    const out = this.dryBus!;
    const rev = this.reverbSend!;

    if (midi === 35 || midi === 36) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, start);
      osc.frequency.exponentialRampToValueAtTime(42, start + 0.085);
      g.gain.setValueAtTime(0.65 * gainScale, start);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(g);
      g.connect(out);
      osc.start(start);
      osc.stop(start + 0.26);
      if (!this.offlineMode) this.registerSimpleVoice(g, [osc], start + 0.26);
      return;
    }

    if (midi === 38 || midi === 40) {
      const body = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(195, start);
      body.frequency.exponentialRampToValueAtTime(115, start + 0.08);
      bodyGain.gain.setValueAtTime(0.32 * gainScale, start);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
      body.connect(bodyGain);
      bodyGain.connect(out);
      body.start(start);
      body.stop(start + 0.15);

      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'highpass';
      bp.frequency.value = 1400;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.38 * gainScale, start);
      nGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.19);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(out);
      nGain.connect(rev);
      noise.start(start);
      noise.stop(start + 0.21);

      if (!this.offlineMode) this.registerSimpleVoice(nGain, [body, noise], start + 0.21);
      return;
    }

    if (midi === 39) {
      const g = ctx.createGain();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1350;
      bp.Q.value = 1.6;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      g.gain.setValueAtTime(0.0001, start);
      for (const offset of [0, 0.011, 0.022]) {
        g.gain.setValueAtTime(0.36 * gainScale, start + offset);
        g.gain.exponentialRampToValueAtTime(0.05 * gainScale, start + offset + 0.009);
      }
      g.gain.setValueAtTime(0.34 * gainScale, start + 0.032);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      noise.connect(bp);
      bp.connect(g);
      g.connect(out);
      g.connect(rev);
      noise.start(start);
      noise.stop(start + 0.24);
      if (!this.offlineMode) this.registerSimpleVoice(g, [noise], start + 0.24);
      return;
    }

    if (midi === 42 || midi === 44 || midi === 46) {
      const isOpen = midi === 46;
      const decay = isOpen ? 0.32 : 0.055;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.24 * gainScale, start);
      g.gain.exponentialRampToValueAtTime(0.0001, start + decay);
      noise.connect(hp);
      hp.connect(g);
      g.connect(out);
      noise.start(start);
      noise.stop(start + decay + 0.02);
      if (!this.offlineMode) this.registerSimpleVoice(g, [noise], start + decay + 0.02);
      return;
    }

    if ([49, 51, 52, 53, 55, 57, 59].includes(midi)) {
      const isRide = midi === 51 || midi === 53 || midi === 59;
      const decay = isRide ? 0.55 : 0.95;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = isRide ? 5200 : 4200;
      const g = ctx.createGain();
      g.gain.setValueAtTime((isRide ? 0.2 : 0.28) * gainScale, start);
      g.gain.exponentialRampToValueAtTime(0.0001, start + decay);
      noise.connect(hp);
      hp.connect(g);
      g.connect(out);
      g.connect(rev);
      noise.start(start);
      noise.stop(start + decay + 0.03);
      if (!this.offlineMode) this.registerSimpleVoice(g, [noise], start + decay + 0.03);
      return;
    }

    const tomFreqs: Record<number, number> = {
      41: 85,
      43: 100,
      45: 120,
      47: 145,
      48: 175,
      50: 210,
    };
    if (tomFreqs[midi]) {
      const base = tomFreqs[midi];
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * 1.45, start);
      osc.frequency.exponentialRampToValueAtTime(base, start + 0.12);
      g.gain.setValueAtTime(0.42 * gainScale, start);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      osc.connect(g);
      g.connect(out);
      osc.start(start);
      osc.stop(start + 0.3);
      if (!this.offlineMode) this.registerSimpleVoice(g, [osc], start + 0.3);
      return;
    }

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = midi === 56 ? 'square' : 'triangle';
    const f = 320 + (midi % 24) * 38;
    osc.frequency.setValueAtTime(f, start);
    g.gain.setValueAtTime(0.24 * gainScale, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
    osc.connect(g);
    g.connect(out);
    osc.start(start);
    osc.stop(start + 0.11);
    if (!this.offlineMode) this.registerSimpleVoice(g, [osc], start + 0.11);
  }

  private registerSimpleVoice(
    gain: GainNode,
    nodes: AudioScheduledSourceNode[],
    stopAt: number
  ): void {
    this.activeVoices.push({
      stopAt,
      kill: (now) => {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
        for (const n of nodes) {
          try {
            n.stop(now + 0.025);
          } catch {
            // ignore
          }
        }
      },
    });
  }

  private createNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createRoomImpulse(ctx: BaseAudioContext, durationSec: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * env * 0.5;
      }
    }
    return impulse;
  }
}
