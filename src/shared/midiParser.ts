import { getInstrumentName } from './gmInstruments';
import {
  MidiControlChange,
  MidiNote,
  MidiPitchBend,
  MidiSong,
  MidiTrack,
  TRACK_PALETTE,
  TempoEvent,
  TimeSignatureEvent,
} from './types';

class BinaryReader {
  private pos = 0;
  constructor(private readonly data: Uint8Array) {}

  get offset(): number {
    return this.pos;
  }

  get remaining(): number {
    return this.data.length - this.pos;
  }

  seek(offset: number): void {
    this.pos = Math.max(0, Math.min(this.data.length, offset));
  }

  skip(bytes: number): void {
    this.seek(this.pos + bytes);
  }

  readUint8(): number {
    if (this.pos >= this.data.length) {
      throw new Error('Unexpected end of MIDI data');
    }
    return this.data[this.pos++];
  }

  peekUint8(): number {
    if (this.pos >= this.data.length) {
      throw new Error('Unexpected end of MIDI data');
    }
    return this.data[this.pos];
  }

  readUint16BE(): number {
    const a = this.readUint8();
    const b = this.readUint8();
    return (a << 8) | b;
  }

  readUint32BE(): number {
    const a = this.readUint8();
    const b = this.readUint8();
    const c = this.readUint8();
    const d = this.readUint8();
    return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
  }

  readAscii(len: number): string {
    const end = Math.min(this.data.length, this.pos + len);
    let out = '';
    for (let i = this.pos; i < end; i++) {
      out += String.fromCharCode(this.data[i]);
    }
    this.pos = end;
    return out;
  }

  readBytes(len: number): Uint8Array {
    const end = Math.min(this.data.length, this.pos + len);
    const slice = this.data.subarray(this.pos, end);
    this.pos = end;
    return slice;
  }

  readVarInt(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = this.readUint8();
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) {
        return value;
      }
    }
    return value;
  }
}

interface RawTrack {
  name: string;
  notes: MidiNote[];
  controlChanges: MidiControlChange[];
  pitchBends: MidiPitchBend[];
  programsByChannel: Map<number, number>;
  channelCounts: Map<number, number>;
}

let idCounter = 1;
export function nextId(prefix: string): string {
  return `${prefix}_${(idCounter++).toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\0+$/, '').trim();
  } catch {
    let s = '';
    for (let i = 0; i < bytes.length; i++) {
      s += String.fromCharCode(bytes[i]);
    }
    return s.replace(/\0+$/, '').trim();
  }
}

export function parseMidi(buffer: Uint8Array): MidiSong {
  if (buffer.length < 14) {
    throw new Error('File is too small to be a valid Standard MIDI File.');
  }

  const reader = new BinaryReader(buffer);

  // Skip RIFF/RMID wrapper if present
  const firstTag = reader.readAscii(4);
  if (firstTag === 'RIFF') {
    let foundMThd = false;
    for (let i = 0; i < buffer.length - 4; i++) {
      if (
        buffer[i] === 0x4d &&
        buffer[i + 1] === 0x54 &&
        buffer[i + 2] === 0x68 &&
        buffer[i + 3] === 0x64
      ) {
        reader.seek(i + 4);
        foundMThd = true;
        break;
      }
    }
    if (!foundMThd) {
      throw new Error('RIFF file does not contain an MThd MIDI header.');
    }
  } else if (firstTag !== 'MThd') {
    throw new Error(`Invalid MIDI header: expected "MThd", got "${firstTag}".`);
  }

  const headerLength = reader.readUint32BE();
  const headerEnd = reader.offset + headerLength;
  const format = reader.readUint16BE();
  const trackCount = reader.readUint16BE();
  const division = reader.readUint16BE();
  reader.seek(headerEnd);

  let ppq = 480;
  if ((division & 0x8000) === 0) {
    ppq = Math.max(1, division & 0x7fff);
  } else {
    // SMPTE timecode fallback: frames/sec * ticks/frame
    const fpsByte = (division >> 8) & 0xff;
    const fps = fpsByte >= 128 ? 256 - fpsByte : fpsByte;
    const ticksPerFrame = division & 0xff;
    ppq = Math.max(1, Math.round((fps * ticksPerFrame) / 2));
  }

  const tempos: TempoEvent[] = [];
  const timeSignatures: TimeSignatureEvent[] = [];
  let keySignature: MidiSong['keySignature'];
  const rawTracks: RawTrack[] = [];

  for (let t = 0; t < trackCount && reader.remaining >= 8; t++) {
    const chunkId = reader.readAscii(4);
    const chunkLen = reader.readUint32BE();
    const chunkEnd = Math.min(buffer.length, reader.offset + chunkLen);

    if (chunkId !== 'MTrk') {
      reader.seek(chunkEnd);
      continue;
    }

    const raw: RawTrack = {
      name: '',
      notes: [],
      controlChanges: [],
      pitchBends: [],
      programsByChannel: new Map<number, number>(),
      channelCounts: new Map<number, number>(),
    };

    // Active notes keyed by (channel * 128 + pitch) as FIFO stack to handle overlapping notes
    const activeNotes = new Map<number, Array<{ startTick: number; velocity: number }>>();

    let tick = 0;
    let runningStatus = 0;

    while (reader.offset < chunkEnd) {
      const delta = reader.readVarInt();
      tick += delta;
      if (reader.offset >= chunkEnd) break;

      let status = reader.peekUint8();
      if ((status & 0x80) !== 0) {
        status = reader.readUint8();
        if (status < 0xf0) {
          runningStatus = status;
        } else if (status === 0xf0 || status === 0xf7) {
          runningStatus = 0;
        }
      } else {
        status = runningStatus;
        if (status === 0) {
          // Malformed stream without running status; bail cleanly from track
          break;
        }
      }

      if (status === 0xff) {
        // Meta event
        if (reader.offset >= chunkEnd) break;
        const metaType = reader.readUint8();
        const len = reader.readVarInt();
        const payload = reader.readBytes(Math.min(len, chunkEnd - reader.offset));

        if (metaType === 0x2f) {
          // End of Track
          break;
        } else if (metaType === 0x03) {
          const decoded = decodeText(payload);
          if (decoded && !raw.name) {
            raw.name = decoded;
          }
        } else if (metaType === 0x51 && payload.length >= 3) {
          const usPerBeat = (payload[0] << 16) | (payload[1] << 8) | payload[2];
          if (usPerBeat > 0) {
            tempos.push({
              tick,
              microsecondsPerBeat: usPerBeat,
              bpm: Math.round((60_000_000 / usPerBeat) * 100) / 100,
            });
          }
        } else if (metaType === 0x58 && payload.length >= 2) {
          const numerator = payload[0] || 4;
          const denominator = Math.pow(2, payload[1] || 2);
          timeSignatures.push({ tick, numerator, denominator });
        } else if (metaType === 0x59 && payload.length >= 2) {
          const sf = payload[0] > 127 ? payload[0] - 256 : payload[0];
          keySignature = { sharpsFlats: sf, isMinor: payload[1] === 1 };
        }
      } else if (status === 0xf0 || status === 0xf7) {
        // SysEx event
        const len = reader.readVarInt();
        reader.skip(Math.min(len, chunkEnd - reader.offset));
      } else {
        const eventType = status & 0xf0;
        const channel = status & 0x0f;

        if (eventType === 0x80 || eventType === 0x90) {
          if (reader.offset + 2 > chunkEnd) break;
          const pitch = reader.readUint8() & 0x7f;
          const velocity = reader.readUint8() & 0x7f;
          const key = channel * 128 + pitch;

          if (eventType === 0x90 && velocity > 0) {
            raw.channelCounts.set(channel, (raw.channelCounts.get(channel) ?? 0) + 1);
            let queue = activeNotes.get(key);
            if (!queue) {
              queue = [];
              activeNotes.set(key, queue);
            }
            queue.push({ startTick: tick, velocity });
          } else {
            const queue = activeNotes.get(key);
            if (queue && queue.length > 0) {
              const started = queue.shift()!;
              const durationTicks = Math.max(1, tick - started.startTick);
              raw.notes.push({
                id: nextId('n'),
                midi: pitch,
                startTick: started.startTick,
                durationTicks,
                velocity: started.velocity,
                channel,
              });
            }
          }
        } else if (eventType === 0xa0) {
          // Polyphonic Key Pressure
          reader.skip(2);
        } else if (eventType === 0xb0) {
          // Control Change
          if (reader.offset + 2 > chunkEnd) break;
          const controller = reader.readUint8() & 0x7f;
          const value = reader.readUint8() & 0x7f;
          raw.controlChanges.push({ tick, controller, value, channel });
        } else if (eventType === 0xc0) {
          // Program Change
          if (reader.offset + 1 > chunkEnd) break;
          const program = reader.readUint8() & 0x7f;
          if (!raw.programsByChannel.has(channel)) {
            raw.programsByChannel.set(channel, program);
          }
        } else if (eventType === 0xd0) {
          // Channel Pressure
          reader.skip(1);
        } else if (eventType === 0xe0) {
          // Pitch Bend
          if (reader.offset + 2 > chunkEnd) break;
          const lsb = reader.readUint8() & 0x7f;
          const msb = reader.readUint8() & 0x7f;
          const value = ((msb << 7) | lsb) - 8192;
          raw.pitchBends.push({ tick, value, channel });
        } else {
          // Unknown system common/realtime byte
          break;
        }
      }
    }

    // Close any unclosed notes at the end of the track
    for (const [key, queue] of activeNotes.entries()) {
      const channel = Math.floor(key / 128);
      const pitch = key % 128;
      for (const started of queue) {
        raw.notes.push({
          id: nextId('n'),
          midi: pitch,
          startTick: started.startTick,
          durationTicks: Math.max(Math.round(ppq / 4), tick - started.startTick),
          velocity: started.velocity,
          channel,
        });
      }
    }

    reader.seek(chunkEnd);
    rawTracks.push(raw);
  }

  // Convert raw tracks into editable MidiTrack objects.
  // For SMF Format 0 (single track with multiple channels), split by channel so each instrument gets its own track lane!
  const tracks: MidiTrack[] = [];

  for (const raw of rawTracks) {
    const distinctChannels = Array.from(raw.channelCounts.keys()).sort((a, b) => a - b);

    if (format === 0 && distinctChannels.length > 1) {
      for (const ch of distinctChannels) {
        const chNotes = raw.notes
          .filter((n) => n.channel === ch)
          .sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
        const program = raw.programsByChannel.get(ch) ?? 0;
        const isDrum = ch === 9;
        const idx = tracks.length;
        tracks.push({
          id: nextId('t'),
          name: isDrum ? 'Drums' : getInstrumentName(program, false),
          channel: ch,
          program,
          color: TRACK_PALETTE[idx % TRACK_PALETTE.length],
          muted: false,
          solo: false,
          volume: 0.85,
          isDrum,
          notes: chNotes,
          controlChanges: raw.controlChanges.filter((c) => c.channel === ch),
          pitchBends: raw.pitchBends.filter((p) => p.channel === ch),
        });
      }
      continue;
    }

    // Skip pure tempo/meta tracks with no notes unless there are no note tracks at all
    if (raw.notes.length === 0) {
      continue;
    }

    let primaryChannel = 0;
    let maxCount = -1;
    for (const [ch, count] of raw.channelCounts.entries()) {
      if (count > maxCount) {
        maxCount = count;
        primaryChannel = ch;
      }
    }

    const program = raw.programsByChannel.get(primaryChannel) ?? 0;
    const isDrum = primaryChannel === 9;
    const idx = tracks.length;
    raw.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);

    tracks.push({
      id: nextId('t'),
      name: raw.name || (isDrum ? 'Drums' : getInstrumentName(program, false)),
      channel: primaryChannel,
      program,
      color: TRACK_PALETTE[idx % TRACK_PALETTE.length],
      muted: false,
      solo: false,
      volume: 0.85,
      isDrum,
      notes: raw.notes,
      controlChanges: raw.controlChanges,
      pitchBends: raw.pitchBends,
    });
  }

  // Always guarantee at least one track so empty MIDI files are immediately editable
  if (tracks.length === 0) {
    tracks.push({
      id: nextId('t'),
      name: 'Piano',
      channel: 0,
      program: 0,
      color: TRACK_PALETTE[0],
      muted: false,
      solo: false,
      volume: 0.85,
      isDrum: false,
      notes: [],
      controlChanges: [],
      pitchBends: [],
    });
  }

  if (tempos.length === 0) {
    tempos.push({ tick: 0, microsecondsPerBeat: 500000, bpm: 120 });
  } else {
    tempos.sort((a, b) => a.tick - b.tick);
  }

  if (timeSignatures.length === 0) {
    timeSignatures.push({ tick: 0, numerator: 4, denominator: 4 });
  } else {
    timeSignatures.sort((a, b) => a.tick - b.tick);
  }

  const totalTicks = computeTotalTicks(tracks, ppq);

  return {
    format,
    ppq,
    tempos,
    timeSignatures,
    tracks,
    totalTicks,
    keySignature,
  };
}

export function computeTotalTicks(tracks: MidiTrack[], ppq: number): number {
  let maxEnd = 0;
  for (const track of tracks) {
    for (const note of track.notes) {
      const end = note.startTick + note.durationTicks;
      if (end > maxEnd) maxEnd = end;
    }
  }
  return maxEnd > 0 ? maxEnd : ppq * 16;
}

/**
 * Crops a MidiSong to [startTick, endTick], clipping notes at boundaries and shifting everything so startTick becomes 0.
 */
export function trimSongToRange(song: MidiSong, startTick: number, endTick: number): MidiSong {
  const start = Math.max(0, Math.round(startTick));
  const end = Math.max(start + 1, Math.round(endTick));

  for (const track of song.tracks) {
    const keptNotes = [];
    for (const note of track.notes) {
      const nStart = note.startTick;
      const nEnd = note.startTick + note.durationTicks;
      if (nEnd <= start || nStart >= end) continue;
      const clippedStart = Math.max(start, nStart);
      const clippedEnd = Math.min(end, nEnd);
      const dur = Math.max(1, clippedEnd - clippedStart);
      keptNotes.push({
        ...note,
        startTick: clippedStart - start,
        durationTicks: dur,
      });
    }
    keptNotes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
    track.notes = keptNotes;

    track.controlChanges = track.controlChanges
      .filter((cc) => cc.tick >= start && cc.tick <= end)
      .map((cc) => ({ ...cc, tick: cc.tick - start }));

    track.pitchBends = track.pitchBends
      .filter((pb) => pb.tick >= start && pb.tick <= end)
      .map((pb) => ({ ...pb, tick: pb.tick - start }));
  }

  // Preserve active tempo at `start` plus any tempo changes inside [start, end]
  const sortedTempos = [...song.tempos].sort((a, b) => a.tick - b.tick);
  let activeTempo = sortedTempos[0] ?? { tick: 0, microsecondsPerBeat: 500000, bpm: 120 };
  for (const t of sortedTempos) {
    if (t.tick <= start) activeTempo = t;
  }
  const insideTempos = sortedTempos
    .filter((t) => t.tick > start && t.tick < end)
    .map((t) => ({ ...t, tick: t.tick - start }));
  song.tempos = [{ ...activeTempo, tick: 0 }, ...insideTempos];

  // Preserve active time signature at `start` plus changes inside [start, end]
  const sortedTs = [...song.timeSignatures].sort((a, b) => a.tick - b.tick);
  let activeTs = sortedTs[0] ?? { tick: 0, numerator: 4, denominator: 4 };
  for (const ts of sortedTs) {
    if (ts.tick <= start) activeTs = ts;
  }
  const insideTs = sortedTs
    .filter((ts) => ts.tick > start && ts.tick < end)
    .map((ts) => ({ ...ts, tick: ts.tick - start }));
  song.timeSignatures = [{ ...activeTs, tick: 0 }, ...insideTs];

  song.totalTicks = computeTotalTicks(song.tracks, song.ppq);
  return song;
}

export function createEmptySong(bpm = 120, ppq = 480): MidiSong {
  const usPerBeat = Math.round(60_000_000 / bpm);
  return {
    format: 1,
    ppq,
    tempos: [{ tick: 0, microsecondsPerBeat: usPerBeat, bpm }],
    timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }],
    tracks: [
      {
        id: nextId('t'),
        name: 'Acoustic Grand Piano',
        channel: 0,
        program: 0,
        color: TRACK_PALETTE[0],
        muted: false,
        solo: false,
        volume: 0.85,
        isDrum: false,
        notes: [],
        controlChanges: [],
        pitchBends: [],
      },
    ],
    totalTicks: ppq * 16,
  };
}
