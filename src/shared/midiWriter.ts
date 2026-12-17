import { MidiSong, MidiTrack } from './types';

function writeVarInt(out: number[], value: number): void {
  let v = Math.max(0, Math.floor(value));
  const bytes: number[] = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.push((v & 0x7f) | 0x80);
    v >>= 7;
  }
  for (let i = bytes.length - 1; i >= 0; i--) {
    out.push(bytes[i]);
  }
}

function writeUint16BE(out: number[], value: number): void {
  out.push((value >> 8) & 0xff, value & 0xff);
}

function writeUint32BE(out: number[], value: number): void {
  out.push(
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff
  );
}

function writeAscii(out: number[], text: string): void {
  for (let i = 0; i < text.length; i++) {
    out.push(text.charCodeAt(i) & 0x7f);
  }
}

interface RawEvent {
  tick: number;
  order: number; // Tie-breaker: meta (0) < program (1) < CC/bend (2) < noteOff (3) < noteOn (4)
  bytes: number[];
}

function encodeTrackChunk(events: RawEvent[]): number[] {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const body: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    const tick = Math.max(prevTick, Math.round(ev.tick));
    const delta = tick - prevTick;
    prevTick = tick;
    writeVarInt(body, delta);
    for (let i = 0; i < ev.bytes.length; i++) {
      body.push(ev.bytes[i]);
    }
  }

  // End of Track meta event
  writeVarInt(body, 0);
  body.push(0xff, 0x2f, 0x00);

  const chunk: number[] = [];
  writeAscii(chunk, 'MTrk');
  writeUint32BE(chunk, body.length);
  for (let i = 0; i < body.length; i++) {
    chunk.push(body[i]);
  }
  return chunk;
}

function buildConductorEvents(song: MidiSong): RawEvent[] {
  const events: RawEvent[] = [];

  for (const ts of song.timeSignatures) {
    const denomPower = Math.max(0, Math.round(Math.log2(Math.max(1, ts.denominator))));
    events.push({
      tick: Math.max(0, Math.round(ts.tick)),
      order: 0,
      bytes: [0xff, 0x58, 0x04, ts.numerator & 0xff, denomPower & 0xff, 24, 8],
    });
  }

  if (song.keySignature) {
    const sf = song.keySignature.sharpsFlats < 0
      ? 256 + song.keySignature.sharpsFlats
      : song.keySignature.sharpsFlats;
    events.push({
      tick: 0,
      order: 0,
      bytes: [0xff, 0x59, 0x02, sf & 0xff, song.keySignature.isMinor ? 1 : 0],
    });
  }

  for (const tempo of song.tempos) {
    const us = Math.max(1000, Math.round(tempo.microsecondsPerBeat));
    events.push({
      tick: Math.max(0, Math.round(tempo.tick)),
      order: 0,
      bytes: [0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff],
    });
  }

  return events;
}

function buildTrackEvents(track: MidiTrack): RawEvent[] {
  const events: RawEvent[] = [];
  const ch = (track.isDrum ? 9 : track.channel) & 0x0f;

  // Track Name meta event
  if (track.name) {
    const nameBytes = Array.from(new TextEncoder().encode(track.name));
    const metaHeader: number[] = [0xff, 0x03];
    writeVarInt(metaHeader, nameBytes.length);
    events.push({
      tick: 0,
      order: 0,
      bytes: [...metaHeader, ...nameBytes],
    });
  }

  // Program change at tick 0 (for non-drum channels)
  if (!track.isDrum) {
    events.push({
      tick: 0,
      order: 1,
      bytes: [0xc0 | ch, track.program & 0x7f],
    });
  }

  // Control Changes
  for (const cc of track.controlChanges) {
    events.push({
      tick: Math.max(0, Math.round(cc.tick)),
      order: 2,
      bytes: [0xb0 | ch, cc.controller & 0x7f, cc.value & 0x7f],
    });
  }

  // Pitch Bends
  for (const pb of track.pitchBends) {
    const unsigned = Math.max(0, Math.min(16383, Math.round(pb.value + 8192)));
    const lsb = unsigned & 0x7f;
    const msb = (unsigned >> 7) & 0x7f;
    events.push({
      tick: Math.max(0, Math.round(pb.tick)),
      order: 2,
      bytes: [0xe0 | ch, lsb, msb],
    });
  }

  // Notes
  for (const note of track.notes) {
    const pitch = Math.max(0, Math.min(127, Math.round(note.midi)));
    const velocity = Math.max(1, Math.min(127, Math.round(note.velocity)));
    const start = Math.max(0, Math.round(note.startTick));
    const end = start + Math.max(1, Math.round(note.durationTicks));

    events.push({
      tick: start,
      order: 4,
      bytes: [0x90 | ch, pitch, velocity],
    });
    events.push({
      tick: end,
      order: 3,
      bytes: [0x80 | ch, pitch, 0],
    });
  }

  return events;
}

/**
 * Serializes a MidiSong into a valid Standard MIDI File (SMF Format 1).
 */
export function writeMidi(song: MidiSong): Uint8Array {
  const ppq = Math.max(1, Math.min(32767, Math.round(song.ppq || 480)));
  const conductorTrack = encodeTrackChunk(buildConductorEvents(song));
  const musicTracks = song.tracks.map((track) => encodeTrackChunk(buildTrackEvents(track)));
  const totalTracks = 1 + musicTracks.length;

  const out: number[] = [];
  // MThd Header
  writeAscii(out, 'MThd');
  writeUint32BE(out, 6);
  writeUint16BE(out, 1); // Format 1 (multi-track synchronous)
  writeUint16BE(out, totalTracks);
  writeUint16BE(out, ppq);

  for (const byte of conductorTrack) {
    out.push(byte);
  }
  for (const chunk of musicTracks) {
    for (const byte of chunk) {
      out.push(byte);
    }
  }

  return new Uint8Array(out);
}
