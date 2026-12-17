import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import { createRequire } from 'module';

// Bundle midiWriter on the fly to reuse exact project serialization
const built = await esbuild.build({
  entryPoints: ['src/shared/midiWriter.ts'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
});

const mod = { exports: {} };
const fn = new Function('exports', 'require', 'module', built.outputFiles[0].text);
fn(mod.exports, createRequire(import.meta.url), mod);
const { writeMidi } = mod.exports;

const ppq = 480;
const beat = ppq;
const eighth = ppq / 2;
const sixteenth = ppq / 4;

let nid = 1;
const note = (midi, startTick, durationTicks, velocity, channel) => ({
  id: `s_${nid++}`,
  midi,
  startTick: Math.round(startTick),
  durationTicks: Math.round(durationTicks),
  velocity,
  channel,
});

function buildMidnightGroove() {
  const bpm = 112;
  const usPerBeat = Math.round(60_000_000 / bpm);

  // Chord progression over 4 bars, repeated twice (8 bars): Dm9 -> G13 -> Cmaj9 -> A7alt
  const chords = [
    [50, 57, 60, 64, 69], // Dm9
    [55, 59, 64, 65, 69], // G13
    [48, 55, 59, 62, 64], // Cmaj9
    [45, 52, 55, 61, 64], // A7
  ];

  const epNotes = [];
  const bassNotes = [];
  const leadNotes = [];
  const drumNotes = [];

  for (let bar = 0; bar < 8; bar++) {
    const barStart = bar * 4 * beat;
    const chord = chords[bar % chords.length];

    // Electric Piano comping (syncopated)
    const compHits = [
      { off: 0, dur: beat * 1.5, vel: 86 },
      { off: beat * 1.5, dur: beat * 1.25, vel: 72 },
      { off: beat * 3, dur: beat * 0.9, vel: 80 },
    ];
    for (const h of compHits) {
      chord.forEach((p, idx) => {
        epNotes.push(note(p, barStart + h.off + idx * 12, h.dur, h.vel - idx * 3, 0));
      });
    }

    // Synth Bass groove
    const root = chord[0] - 12;
    const fifth = root + 7;
    const oct = root + 12;
    const bassPattern = [
      [root, 0, beat * 0.75, 108],
      [root, beat * 0.75, sixteenth * 3, 86],
      [fifth, beat * 1.5, beat * 0.5, 96],
      [oct, beat * 2.25, beat * 0.5, 92],
      [fifth, beat * 3.0, beat * 0.5, 94],
      [root + 2, beat * 3.5, beat * 0.45, 84],
    ];
    for (const [p, off, dur, vel] of bassPattern) {
      bassNotes.push(note(p, barStart + off, dur, vel, 1));
    }

    // Synth Lead melody (enters on bar 2)
    if (bar >= 1) {
      const motifs = [
        [
          [76, 0, eighth * 1.5, 96],
          [74, eighth * 1.5, eighth * 1.5, 90],
          [72, beat * 1.5, beat * 0.5, 94],
          [69, beat * 2.25, beat * 1.25, 88],
        ],
        [
          [72, beat * 0.5, eighth, 92],
          [74, beat * 1.0, eighth, 95],
          [76, beat * 1.5, beat, 102],
          [79, beat * 2.75, beat * 0.75, 98],
          [76, beat * 3.5, eighth, 85],
        ],
      ];
      const motif = motifs[bar % 2];
      for (const [p, off, dur, vel] of motif) {
        leadNotes.push(note(p, barStart + off, dur, vel, 2));
      }
    }

    // Drums (Channel 10 = index 9)
    // Kick on 1, 2.75, 3.5
    for (const off of [0, beat * 2.5, beat * 3.25]) {
      drumNotes.push(note(36, barStart + off, sixteenth, 118, 9));
    }
    // Snare on 2 & 4 + ghost note
    drumNotes.push(note(38, barStart + beat, sixteenth * 2, 110, 9));
    drumNotes.push(note(38, barStart + beat * 3, sixteenth * 2, 114, 9));
    drumNotes.push(note(38, barStart + beat * 1.75, sixteenth, 52, 9));

    // Hi-hats on 8ths, open hat on beat 4.5
    for (let i = 0; i < 8; i++) {
      const isOpen = i === 7;
      drumNotes.push(
        note(isOpen ? 46 : 42, barStart + i * eighth, isOpen ? eighth : sixteenth, i % 2 === 0 ? 84 : 62, 9)
      );
    }

    // Crash on bar 0 & 4
    if (bar === 0 || bar === 4) {
      drumNotes.push(note(49, barStart, beat, 96, 9));
    }
  }

  return {
    format: 1,
    ppq,
    tempos: [{ tick: 0, microsecondsPerBeat: usPerBeat, bpm }],
    timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }],
    totalTicks: 8 * 4 * beat,
    tracks: [
      {
        id: 't_ep',
        name: 'Electric Piano',
        channel: 0,
        program: 4,
        color: '#4ea8de',
        muted: false,
        solo: false,
        volume: 0.85,
        isDrum: false,
        notes: epNotes,
        controlChanges: [],
        pitchBends: [],
      },
      {
        id: 't_bass',
        name: 'Synth Bass',
        channel: 1,
        program: 38,
        color: '#52c48c',
        muted: false,
        solo: false,
        volume: 0.9,
        isDrum: false,
        notes: bassNotes,
        controlChanges: [],
        pitchBends: [],
      },
      {
        id: 't_lead',
        name: 'Analog Lead',
        channel: 2,
        program: 81,
        color: '#9b7bf7',
        muted: false,
        solo: false,
        volume: 0.78,
        isDrum: false,
        notes: leadNotes,
        controlChanges: [],
        pitchBends: [],
      },
      {
        id: 't_drums',
        name: 'Studio Kit',
        channel: 9,
        program: 0,
        color: '#f26b5b',
        muted: false,
        solo: false,
        volume: 0.88,
        isDrum: true,
        notes: drumNotes,
        controlChanges: [],
        pitchBends: [],
      },
    ],
  };
}

function buildPreludeInC() {
  const bpm = 96;
  const usPerBeat = Math.round(60_000_000 / bpm);

  // Flowing arpeggiated harmonies: C -> Am -> F -> G -> Em -> Am -> Dm7 -> G7 -> C
  const bars = [
    [48, 55, 60, 64, 67], // C
    [45, 52, 60, 64, 69], // Am
    [41, 48, 57, 60, 65], // F
    [43, 50, 59, 62, 67], // G
    [40, 47, 55, 59, 64], // Em
    [45, 52, 60, 64, 69], // Am
    [50, 57, 60, 65, 69], // Dm7
    [43, 50, 59, 65, 67], // G7
  ];

  const pianoNotes = [];
  const stringsNotes = [];

  bars.forEach((chord, barIdx) => {
    const start = barIdx * 4 * beat;
    // Left-hand held bass
    pianoNotes.push(note(chord[0], start, beat * 3.9, 82, 0));
    pianoNotes.push(note(chord[1], start + sixteenth, beat * 3.75, 72, 0));

    // Rolling 16th-note arpeggio pattern across 16 steps
    const arpSeq = [2, 3, 4, 3, 2, 4, 3, 4, 2, 3, 4, 3, 2, 4, 3, 2];
    arpSeq.forEach((idx, step) => {
      const vel = step % 4 === 0 ? 86 : 68 + (step % 3) * 5;
      pianoNotes.push(note(chord[idx], start + step * sixteenth, sixteenth * 1.4, vel, 0));
    });

    // Lush String Ensemble pad on bars 2..7
    if (barIdx >= 2) {
      stringsNotes.push(note(chord[2] + 12, start, beat * 3.9, 64, 1));
      stringsNotes.push(note(chord[4], start, beat * 3.9, 58, 1));
    }
  });

  // Final resolving C chord on bar 8
  const endStart = bars.length * 4 * beat;
  [48, 55, 60, 64, 67, 72].forEach((p, i) => {
    pianoNotes.push(note(p, endStart + i * 24, beat * 4, 90 - i * 4, 0));
  });
  stringsNotes.push(note(64, endStart, beat * 4, 68, 1));
  stringsNotes.push(note(72, endStart, beat * 4, 64, 1));

  return {
    format: 1,
    ppq,
    tempos: [{ tick: 0, microsecondsPerBeat: usPerBeat, bpm }],
    timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }],
    totalTicks: (bars.length + 1) * 4 * beat,
    tracks: [
      {
        id: 'p_piano',
        name: 'Grand Piano',
        channel: 0,
        program: 0,
        color: '#4ea8de',
        muted: false,
        solo: false,
        volume: 0.9,
        isDrum: false,
        notes: pianoNotes,
        controlChanges: [],
        pitchBends: [],
      },
      {
        id: 'p_strings',
        name: 'String Ensemble',
        channel: 1,
        program: 48,
        color: '#eab308',
        muted: false,
        solo: false,
        volume: 0.65,
        isDrum: false,
        notes: stringsNotes,
        controlChanges: [],
        pitchBends: [],
      },
    ],
  };
}

fs.mkdirSync('samples', { recursive: true });

const grooveBytes = writeMidi(buildMidnightGroove());
fs.writeFileSync(path.join('samples', 'midnight-groove.mid'), grooveBytes);

const preludeBytes = writeMidi(buildPreludeInC());
fs.writeFileSync(path.join('samples', 'prelude-in-c.mid'), preludeBytes);

console.log(`Generated samples/midnight-groove.mid (${grooveBytes.length} bytes)`);
console.log(`Generated samples/prelude-in-c.mid (${preludeBytes.length} bytes)`);
