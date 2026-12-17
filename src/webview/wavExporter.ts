import {
  encodePcmChannelsToWav,
  resolvePitchBendPoints,
  resolveSustainEndTick,
} from '../shared/audioUtils';
import { TempoMap } from '../shared/tempoMap';
import { MidiSong } from '../shared/types';
import { WebAudioSynth } from './synth';

/**
 * Renders the MidiSong offline via OfflineAudioContext and encodes it as a 16-bit Stereo PCM WAV (base64).
 */
export async function renderSongToWavBase64(
  song: MidiSong,
  options: {
    speedMultiplier?: number;
    transposeSemitones?: number;
    masterVolume?: number;
    sampleRate?: number;
  } = {}
): Promise<string> {
  const sampleRate = options.sampleRate ?? 44100;
  const speed = Math.max(0.25, Math.min(2.5, options.speedMultiplier ?? 1));
  const transpose = options.transposeSemitones ?? 0;
  const masterVolume = options.masterVolume ?? 0.85;

  const tempoMap = TempoMap.fromSong(song);
  const tailSec = 1.6;
  const durationSec = Math.min(600, Math.max(1, tempoMap.tickToSeconds(song.totalTicks) / speed + tailSec));
  const totalFrames = Math.ceil(durationSec * sampleRate);

  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);
  const synth = new WebAudioSynth(offlineCtx);
  synth.setVolume(masterVolume);

  const anySolo = song.tracks.some((t) => t.solo);
  const maxSustainTicks = song.ppq * 16;

  for (const track of song.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue;
    for (const note of track.notes) {
      const rawEnd = note.startTick + note.durationTicks;
      const effectiveEnd = track.isDrum ? rawEnd : resolveSustainEndTick(track, rawEnd, maxSustainTicks);
      const startSec = tempoMap.tickToSeconds(note.startTick) / speed;
      const endSec = tempoMap.tickToSeconds(effectiveEnd) / speed;
      const dur = Math.max(0.03, endSec - startSec);
      const pitch = track.isDrum
        ? note.midi
        : Math.max(0, Math.min(127, note.midi + transpose));
      const bends = resolvePitchBendPoints(track, note.startTick, effectiveEnd, tempoMap, 0, 0, speed);
      synth.scheduleNote(pitch, note.velocity, startSec + 0.02, dur, track.program, track.isDrum, track.volume, bends);
    }
  }

  const renderedBuffer = await offlineCtx.startRendering();
  const wavBytes = encodeAudioBufferToWav(renderedBuffer);
  return uint8ToBase64(wavBytes);
}

export function encodeAudioBufferToWav(buffer: AudioBuffer): Uint8Array {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }
  return encodePcmChannelsToWav(channels, buffer.sampleRate);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}
