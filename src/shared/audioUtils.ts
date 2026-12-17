import { TempoMap } from './tempoMap';
import { MidiTrack } from './types';

export interface PitchBendPoint {
  time: number;
  /** Offset in cents (standard GM ±200 cents) */
  cents: number;
}

/**
 * Resolves the effective sounding end tick of a note taking Sustain Pedal (CC64 >= 64) into account.
 */
export function resolveSustainEndTick(
  track: MidiTrack,
  noteEndTick: number,
  maxExtraTicks: number
): number {
  const sustains = track.controlChanges
    .filter((cc) => cc.controller === 64)
    .sort((a, b) => a.tick - b.tick);
  if (sustains.length === 0) return noteEndTick;

  let pedalDown = false;
  for (const cc of sustains) {
    if (cc.tick <= noteEndTick) {
      pedalDown = cc.value >= 64;
    } else {
      if (pedalDown && cc.value < 64) {
        return Math.min(noteEndTick + maxExtraTicks, cc.tick);
      }
      if (!pedalDown) {
        return noteEndTick;
      }
    }
  }

  return pedalDown ? noteEndTick + Math.round(maxExtraTicks * 0.5) : noteEndTick;
}

/**
 * Extracts pitch bend automation points (in cents, standard GM ±200 cents) active during [startTick, endTick].
 */
export function resolvePitchBendPoints(
  track: MidiTrack,
  startTick: number,
  endTick: number,
  tempoMap: TempoMap,
  songOffsetSec: number,
  playStartAudioTime: number,
  speedMultiplier: number
): PitchBendPoint[] | undefined {
  if (track.isDrum || track.pitchBends.length === 0) return undefined;

  const sorted = [...track.pitchBends].sort((a, b) => a.tick - b.tick);
  let initialVal = 0;
  const inside: Array<{ tick: number; value: number }> = [];

  for (const pb of sorted) {
    if (pb.tick <= startTick) {
      initialVal = pb.value;
    } else if (pb.tick <= endTick) {
      inside.push({ tick: pb.tick, value: pb.value });
    } else {
      break;
    }
  }

  if (initialVal === 0 && inside.length === 0) return undefined;

  const toCents = (v: number) => (v / 8192) * 200;
  const toAudioTime = (tick: number) => {
    const sec = tempoMap.tickToSeconds(tick);
    return playStartAudioTime + (sec - songOffsetSec) / speedMultiplier;
  };

  const points: PitchBendPoint[] = [{ time: toAudioTime(startTick), cents: toCents(initialVal) }];
  for (const ev of inside) {
    points.push({ time: toAudioTime(ev.tick), cents: toCents(ev.value) });
  }
  return points;
}

/**
 * Encodes float32 PCM channels (-1..1) into a 16-bit PCM RIFF WAVE byte array.
 */
export function encodePcmChannelsToWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
      const int16 = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Uint8Array(out);
}
