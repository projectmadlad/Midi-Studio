import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { computeTotalTicks, createEmptySong, parseMidi, trimSongToRange } from '../shared/midiParser';
import { writeMidi } from '../shared/midiWriter';
import { TempoMap } from '../shared/tempoMap';
import { MidiSong, MidiTrack, TRACK_PALETTE } from '../shared/types';
import {
  encodePcmChannelsToWav,
  resolvePitchBendPoints,
  resolveSustainEndTick,
} from '../shared/audioUtils';

describe('MIDI Parser & Writer round-trip', () => {
  it('round-trips a multi-track song with drums, tempos, time signatures, CC and pitch bend', () => {
    const song: MidiSong = {
      format: 1,
      ppq: 480,
      tempos: [
        { tick: 0, microsecondsPerBeat: 500000, bpm: 120 },
        { tick: 1920, microsecondsPerBeat: 400000, bpm: 150 },
      ],
      timeSignatures: [
        { tick: 0, numerator: 4, denominator: 4 },
        { tick: 1920, numerator: 3, denominator: 4 },
      ],
      keySignature: { sharpsFlats: -1, isMinor: true },
      totalTicks: 3840,
      tracks: [
        {
          id: 't1',
          name: 'Lead Synth',
          channel: 0,
          program: 81,
          color: TRACK_PALETTE[0],
          muted: false,
          solo: false,
          volume: 0.9,
          isDrum: false,
          notes: [
            { id: 'n1', midi: 60, startTick: 0, durationTicks: 480, velocity: 100, channel: 0 },
            { id: 'n2', midi: 64, startTick: 480, durationTicks: 480, velocity: 92, channel: 0 },
            { id: 'n3', midi: 67, startTick: 960, durationTicks: 960, velocity: 110, channel: 0 },
          ],
          controlChanges: [{ tick: 0, controller: 7, value: 112, channel: 0 }],
          pitchBends: [{ tick: 960, value: 2048, channel: 0 }],
        },
        {
          id: 't2',
          name: 'Kit',
          channel: 9,
          program: 0,
          color: TRACK_PALETTE[1],
          muted: false,
          solo: false,
          volume: 0.85,
          isDrum: true,
          notes: [
            { id: 'd1', midi: 36, startTick: 0, durationTicks: 120, velocity: 120, channel: 9 },
            { id: 'd2', midi: 38, startTick: 480, durationTicks: 120, velocity: 115, channel: 9 },
            { id: 'd3', midi: 42, startTick: 240, durationTicks: 60, velocity: 80, channel: 9 },
          ],
          controlChanges: [],
          pitchBends: [],
        },
      ],
    };

    const bytes = writeMidi(song);
    const parsed = parseMidi(bytes);

    assert.equal(parsed.ppq, 480);
    assert.equal(parsed.tempos.length, 2);
    assert.equal(parsed.tempos[0].bpm, 120);
    assert.equal(parsed.tempos[1].bpm, 150);
    assert.equal(parsed.timeSignatures.length, 2);
    assert.deepEqual(parsed.timeSignatures[1], { tick: 1920, numerator: 3, denominator: 4 });
    assert.deepEqual(parsed.keySignature, { sharpsFlats: -1, isMinor: true });
    assert.equal(parsed.tracks.length, 2);

    const lead = parsed.tracks[0];
    assert.equal(lead.name, 'Lead Synth');
    assert.equal(lead.program, 81);
    assert.equal(lead.channel, 0);
    assert.equal(lead.isDrum, false);
    assert.equal(lead.notes.length, 3);
    assert.equal(lead.notes[2].midi, 67);
    assert.equal(lead.notes[2].durationTicks, 960);
    assert.equal(lead.controlChanges.length, 1);
    assert.equal(lead.pitchBends[0].value, 2048);

    const kit = parsed.tracks[1];
    assert.equal(kit.name, 'Kit');
    assert.equal(kit.channel, 9);
    assert.equal(kit.isDrum, true);
    assert.equal(kit.notes.length, 3);
    assert.equal(kit.notes[0].midi, 36);
  });

  it('parses SMF Format 0 files with running status and splits channels into tracks', () => {
    // Hand-crafted Format 0 MIDI with running status on channel 0 and channel 9
    const body = [
      // Program change ch 0 -> Electric Piano (4)
      0x00, 0xc0, 0x04,
      // Note On ch 0, C4 (60), vel 100
      0x00, 0x90, 0x3c, 0x64,
      // Running status Note On ch 0, E4 (64), vel 90 at delta 0
      0x00, 0x40, 0x5a,
      // Running status Note On ch 0, C4 vel 0 (Note Off) at delta 120
      0x78, 0x3c, 0x00,
      // Running status Note On ch 0, E4 vel 0 at delta 0
      0x00, 0x40, 0x00,
      // Drum hit ch 9 kick (36) vel 110 at delta 0
      0x00, 0x99, 0x24, 0x6e,
      // Drum off at delta 60
      0x3c, 0x89, 0x24, 0x00,
      // End of Track
      0x00, 0xff, 0x2f, 0x00,
    ];
    const header = [
      0x4d, 0x54, 0x68, 0x64, // MThd
      0x00, 0x00, 0x00, 0x06,
      0x00, 0x00, // Format 0
      0x00, 0x01, // 1 track
      0x00, 0x78, // PPQ = 120
      0x4d, 0x54, 0x72, 0x6b, // MTrk
      0x00, 0x00, 0x00, body.length,
      ...body,
    ];

    const parsed = parseMidi(new Uint8Array(header));
    assert.equal(parsed.ppq, 120);
    assert.equal(parsed.tracks.length, 2);
    assert.equal(parsed.tracks[0].channel, 0);
    assert.equal(parsed.tracks[0].program, 4);
    assert.equal(parsed.tracks[0].notes.length, 2);
    assert.equal(parsed.tracks[0].notes[0].durationTicks, 120);
    assert.equal(parsed.tracks[1].channel, 9);
    assert.equal(parsed.tracks[1].isDrum, true);
    assert.equal(parsed.tracks[1].notes[0].midi, 36);
  });

  it('handles empty song creation and serialization', () => {
    const empty = createEmptySong(110, 480);
    const bytes = writeMidi(empty);
    const parsed = parseMidi(bytes);
    assert.equal(parsed.tempos[0].bpm, 110);
    assert.equal(parsed.tracks.length, 1);
    assert.equal(parsed.tracks[0].notes.length, 0);
  });
});

describe('TempoMap conversions', () => {
  it('converts ticks <-> seconds accurately across tempo changes', () => {
    // 480 ppq: 0..1920 (4 beats) at 120 BPM = 2.0s; 1920..3840 (4 beats) at 60 BPM = 4.0s -> total 6.0s
    const map = new TempoMap(
      480,
      [
        { tick: 0, microsecondsPerBeat: 500000, bpm: 120 },
        { tick: 1920, microsecondsPerBeat: 1000000, bpm: 60 },
      ],
      [{ tick: 0, numerator: 4, denominator: 4 }]
    );

    assert.ok(Math.abs(map.tickToSeconds(1920) - 2.0) < 1e-6);
    assert.ok(Math.abs(map.tickToSeconds(3840) - 6.0) < 1e-6);
    assert.ok(Math.abs(map.secondsToTick(2.0) - 1920) < 1e-3);
    assert.ok(Math.abs(map.secondsToTick(4.0) - 2880) < 1e-3);
    assert.ok(Math.abs(map.secondsToTick(6.0) - 3840) < 1e-3);

    const bbt = map.tickToBarBeatTick(1920 + 480);
    assert.equal(bbt.bar, 2);
    assert.equal(bbt.beat, 2);
    assert.equal(bbt.subTick, 0);
  });
});

describe('Sample MIDI files', () => {
  it('parses generated samples/midnight-groove.mid with 4 tracks including drums', () => {
    const file = path.resolve(process.cwd(), 'samples', 'midnight-groove.mid');
    const bytes = new Uint8Array(fs.readFileSync(file));
    const parsed = parseMidi(bytes);
    assert.equal(parsed.tracks.length, 4);
    assert.equal(parsed.tempos[0].bpm, 112);
    assert.ok(parsed.tracks.some((t) => t.isDrum && t.notes.length > 50));
  });

  it('parses generated samples/prelude-in-c.mid with piano and strings', () => {
    const file = path.resolve(process.cwd(), 'samples', 'prelude-in-c.mid');
    const bytes = new Uint8Array(fs.readFileSync(file));
    const parsed = parseMidi(bytes);
    assert.equal(parsed.tracks.length, 2);
    assert.equal(parsed.tempos[0].bpm, 96);
    assert.ok(parsed.tracks[0].notes.length > 100);
  });
});

describe('Sustain CC64, Pitch Bend & WAV Encoder', () => {
  it('extends note end tick until Sustain (CC64) pedal release', () => {
    const track: MidiTrack = {
      id: 't_sus',
      name: 'Piano',
      channel: 0,
      program: 0,
      color: TRACK_PALETTE[0],
      muted: false,
      solo: false,
      volume: 0.9,
      isDrum: false,
      notes: [],
      controlChanges: [
        { tick: 0, controller: 64, value: 127, channel: 0 },
        { tick: 1920, controller: 64, value: 0, channel: 0 },
      ],
      pitchBends: [],
    };
    assert.equal(resolveSustainEndTick(track, 480, 7680), 1920);
    assert.equal(resolveSustainEndTick(track, 2400, 7680), 2400);
  });

  it('resolves pitch bend automation points in cents across a note span', () => {
    const tempoMap = new TempoMap(480, [{ tick: 0, microsecondsPerBeat: 500000, bpm: 120 }], [{ tick: 0, numerator: 4, denominator: 4 }]);
    const track: MidiTrack = {
      id: 't_pb',
      name: 'Lead',
      channel: 0,
      program: 81,
      color: TRACK_PALETTE[0],
      muted: false,
      solo: false,
      volume: 0.9,
      isDrum: false,
      notes: [],
      controlChanges: [],
      pitchBends: [
        { tick: 0, value: 0, channel: 0 },
        { tick: 480, value: 4096, channel: 0 }, // +1 semitone (+100 cents)
      ],
    };
    const pts = resolvePitchBendPoints(track, 0, 960, tempoMap, 0, 10, 1);
    assert.ok(pts && pts.length === 2);
    assert.equal(pts[0].cents, 0);
    assert.ok(Math.abs(pts[1].cents - 100) < 0.1);
    assert.ok(Math.abs(pts[1].time - 10.5) < 1e-6);
  });

  it('encodes stereo PCM AudioBuffer into valid RIFF WAVE bytes', () => {
    const left = new Float32Array([0, 0.5, -0.5, 1.0]);
    const right = new Float32Array([0, -0.5, 0.5, -1.0]);
    const wav = encodePcmChannelsToWav([left, right], 44100);
    assert.equal(wav.length, 44 + 4 * 2 * 2);
    assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
    assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  });

  it('computes exact short-clip totalTicks without trailing silence and trims ranges cleanly', () => {
    const song = createEmptySong(120, 480);
    song.tracks[0].notes = [
      { id: 'a', midi: 60, startTick: 0, durationTicks: 480, velocity: 90, channel: 0 },
      { id: 'b', midi: 64, startTick: 480, durationTicks: 960, velocity: 90, channel: 0 },
      { id: 'c', midi: 67, startTick: 1920, durationTicks: 480, velocity: 90, channel: 0 },
    ];
    assert.equal(computeTotalTicks(song.tracks, 480), 2400);

    // Trim to [480, 1200]: drops 'a' and 'c', clips 'b' to duration 720 starting at tick 0
    trimSongToRange(song, 480, 1200);
    assert.equal(song.tracks[0].notes.length, 1);
    assert.equal(song.tracks[0].notes[0].midi, 64);
    assert.equal(song.tracks[0].notes[0].startTick, 0);
    assert.equal(song.tracks[0].notes[0].durationTicks, 720);
    assert.equal(song.totalTicks, 720);
  });
});
