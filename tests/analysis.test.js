import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'node:module';
import { Analyzer } from '../src/dsp/analyzer.js';
import { classifyChroma, decide } from '../src/dsp/chords.js';
import { estimateTempo, OnsetDetector } from '../src/dsp/tempo.js';
import { PROFILES } from '../src/dsp/profiles.js';
import { PITCH_CLASSES } from '../src/dsp/notes.js';
import * as S from './signals.js';

const require = createRequire(import.meta.url);
let essentia;
const SR = 48000;

beforeAll(() => {
  const { EssentiaWASM, Essentia } = require('essentia.js');
  essentia = new Essentia(EssentiaWASM);
});

const make = (mode, profileId = 'mpc', sr = SR) => new Analyzer({ essentia, sampleRate: sr, mode, profileId });
const last = (snaps) => snaps[snaps.length - 1];

// ───────────────────────────── Tuner ─────────────────────────────
describe('tuner (INSTRUMENT)', () => {
  it('440 Hz sine → A4, ~0 cents', () => {
    const a = make('instrument', 'general');
    const s = last(S.run(a, S.sine(440, 1.5, SR)));
    expect(s.tuner.status).toBe('ok');
    expect(s.tuner.note).toBe('A');
    expect(s.tuner.octave).toBe(4);
    expect(Math.abs(s.tuner.freq - 440)).toBeLessThan(0.5);
    expect(Math.abs(s.tuner.cents)).toBeLessThan(2);
  });

  for (const [name, note, oct] of [['E2', 'E', 2], ['A3', 'A', 3], ['C5', 'C', 5], ['E6', 'E', 6], ['F#3', 'F#', 3]]) {
    it(`harmonic tone ${name} → ${note}${oct}`, () => {
      const a = make('instrument', 'general');
      const s = last(S.run(a, S.tone(S.noteFreq(name), 1.5, SR, { amp: 0.4 })));
      expect(s.tuner.status).toBe('ok');
      expect(s.tuner.note + s.tuner.octave).toBe(note + oct);
      expect(Math.abs(s.tuner.cents)).toBeLessThan(3);
    });
  }

  for (const cents of [+15, -30, +42]) {
    it(`A3 detuned ${cents} cents`, () => {
      const a = make('instrument', 'general');
      const f = 220 * Math.pow(2, cents / 1200);
      const s = last(S.run(a, S.tone(f, 1.5, SR)));
      expect(s.tuner.note + s.tuner.octave).toBe('A3');
      expect(Math.abs(s.tuner.cents - cents)).toBeLessThan(3);
    });
  }

  it('44.1 kHz sample rate works (no fixed-rate assumption)', () => {
    const a = make('instrument', 'general', 44100);
    const s = last(S.run(a, S.sine(329.63, 1.2, 44100)));
    expect(s.tuner.note + s.tuner.octave).toBe('E4');
  });

  it('silence → no pitch', () => {
    const a = make('instrument');
    const s = last(S.run(a, S.silence(1, SR)));
    expect(s.tuner.status).not.toBe('ok');
  });

  it('white noise → no stable pitch', () => {
    const a = make('instrument');
    const snaps = S.run(a, S.whiteNoise(2, SR, 0.2));
    expect(snaps.filter((s) => s.tuner.status === 'ok').length).toBe(0);
  });

  it('MPC profile: 808-style A1 with the fundamental removed never reports a wrong note', () => {
    const a = make('instrument', 'mpc');
    const bass = S.highpass(S.tone(55, 2, SR, { amp: 0.5, harmonics: 8, from: 2 }), 180, SR);
    const snaps = S.run(a, bass);
    for (const s of snaps) {
      if (s.tuner.status === 'ok') {
        expect(s.tuner.note).toBe('A');
        if (s.tuner.octave === 1) expect(s.tuner.missingFundamental).toBe(true);
      }
    }
  });
});

// ───────────────────────────── Chords ─────────────────────────────
function finalChord(notes, sec = 5, profile = 'mpc', transform = (x) => x) {
  const a = make('sample', profile);
  S.run(a, transform(S.chord(notes, sec, SR)));
  const f = a.finalize();
  return f.timeline;
}

describe('chord detection (SAMPLE)', () => {
  const cases = [
    [['C4', 'E4', 'G4'], 'C'],
    [['A3', 'C4', 'E4'], 'Am'],
    [['F#3', 'A3', 'C#4'], 'F#m'],
    [['D4', 'F#4', 'A4'], 'D'],
    [['G3', 'B3', 'D4'], 'G'],
    [['A#3', 'D4', 'F4'], 'A#'],
  ];
  for (const [notes, label] of cases) {
    it(`triad ${notes.join(' ')} → ${label}`, () => {
      const tl = finalChord(notes);
      expect(tl.length).toBe(1);
      expect(tl[0].label).toBe(label);
    });
  }

  const sevenths = [
    [['C4', 'E4', 'G4', 'B4'], 'Cmaj7'],
    [['D4', 'F4', 'A4', 'C5'], 'Dm7'],
    [['G3', 'B3', 'D4', 'F4'], 'G7'],
    [['A3', 'C4', 'E4', 'G4'], 'Am7'],
  ];
  for (const [notes, label] of sevenths) {
    it(`seventh ${notes.join(' ')} → ${label}`, () => {
      const tl = finalChord(notes);
      expect(tl.map((c) => c.label)).toEqual([label]);
    });
  }

  it('other qualities: dim, aug, sus2, sus4', () => {
    expect(finalChord(['B3', 'D4', 'F4'])[0].label).toBe('Bdim');
    // Augmented triads are symmetric: without a bass note any of the three roots is equally valid.
    expect(['Caug', 'Eaug', 'G#aug']).toContain(finalChord(['C4', 'E4', 'G#4'])[0].label);
    expect(finalChord(['D4', 'E4', 'A4'])[0].label).toBe('Dsus2');
    expect(finalChord(['D4', 'G4', 'A4'])[0].label).toBe('Dsus4');
  });

  it('progression Am7 → Dm7 → G7 → Cmaj7 (×2), no duplicates while a chord sustains', () => {
    const a = make('sample', 'mpc');
    const bar = (n) => S.chord(n, 2, SR);
    const loop = S.concat(bar(['A3', 'C4', 'E4', 'G4']), bar(['D4', 'F4', 'A4', 'C5']), bar(['G3', 'B3', 'D4', 'F4']), bar(['C4', 'E4', 'G4', 'B4']));
    S.run(a, S.repeat(loop, 2));
    const tl = a.finalize().timeline;
    const labels = tl.map((c) => c.label);
    expect(labels).toEqual(['Am7', 'Dm7', 'G7', 'Cmaj7', 'Am7', 'Dm7', 'G7', 'Cmaj7']);
    for (const c of tl.slice(1, -1)) expect(Math.abs(c.dur - 2)).toBeLessThan(0.6);
  });

  it('bright, overtone-rich triad (10 harmonics) is not mistaken for a 7th chord', () => {
    const a = make('sample');
    S.run(a, S.chord(['G3', 'B3', 'D4'], 5, SR, { harmonics: 10 }));
    expect(a.finalize().timeline[0].label).toBe('G');
  });

  it('volume variations (−30 dB and −6 dB) give the same chord', () => {
    expect(finalChord(['A3', 'C4', 'E4'], 5, 'mpc', (x) => S.gain(x, 0.06))[0].label).toBe('Am');
    expect(finalChord(['A3', 'C4', 'E4'], 5, 'mpc', (x) => S.gain(x, 1.6))[0].label).toBe('Am');
  });

  it('through a simulated small speaker (HPF 200 Hz) the chord survives', () => {
    const tl = finalChord(['F#3', 'A3', 'C#4'], 5, 'mpc', (x) => S.highpass(x, 200, SR));
    expect(tl[0].label).toBe('F#m');
  });

  it('flat/ambiguous chroma is rejected instead of guessed', () => {
    const flat = new Float32Array(12).fill(1);
    const { candidates, flat: f } = classifyChroma(flat);
    expect(decide(candidates, f).status).toBe('uncertain');
  });
});

// ───────────────────────────── Key ─────────────────────────────
describe('key detection (SAMPLE)', () => {
  it('I–IV–V–I in G major → G major', () => {
    const a = make('sample');
    const prog = S.concat(S.chord(['G3', 'B3', 'D4'], 2, SR), S.chord(['C4', 'E4', 'G4'], 2, SR), S.chord(['D4', 'F#4', 'A4'], 2, SR), S.chord(['G3', 'B3', 'D4'], 2, SR));
    S.run(a, S.repeat(prog, 2));
    const k = a.finalize().key;
    expect(k.status).toBe('ok');
    expect(PITCH_CLASSES[k.tonicPc] + ' ' + k.mode).toBe('G major');
  });

  it('i–iv–v–i in F# minor → F# minor', () => {
    const a = make('sample');
    const prog = S.concat(S.chord(['F#3', 'A3', 'C#4'], 2, SR), S.chord(['B3', 'D4', 'F#4'], 2, SR), S.chord(['C#4', 'E4', 'G#4'], 2, SR), S.chord(['F#3', 'A3', 'C#4'], 2, SR));
    S.run(a, S.repeat(prog, 2));
    const k = a.finalize().key;
    expect(PITCH_CLASSES[k.tonicPc] + ' ' + k.mode).toBe('F# minor');
  });

  it('iim7–V7–Imaj7 loop with drums through a small speaker → C major (or relative A minor)', () => {
    const a = make('sample');
    const bar = (4 * 60) / 90;
    const loop = S.concat(...[['A3', 'C4', 'E4', 'G4'], ['D4', 'F4', 'A4', 'C5'], ['G3', 'B3', 'D4', 'F4'], ['C4', 'E4', 'G4', 'B4']].map((n) => S.chord(n, bar, SR)));
    const sig = S.highpass(S.mix(loop, S.pulses(90, loop.length / SR, SR, { amp: 0.35 })), 160, SR);
    const snaps = S.run(a, S.repeat(sig, 2).subarray(0, SR * 17));
    const k = a.finalize().key;
    expect(['C major', 'A minor']).toContain(PITCH_CLASSES[k.tonicPc] + ' ' + k.mode);
    // The live display never showed a non-diatonic key on the way.
    for (const s of snaps) if (s.key.status === 'ok') expect(['C major', 'A minor']).toContain(PITCH_CLASSES[s.key.tonicPc] + ' ' + s.key.mode);
  });

  it('i–VI–III–VII in D minor → D minor or its relative F major', () => {
    const a = make('sample');
    const prog = S.concat(...[['D4', 'F4', 'A4'], ['A#3', 'D4', 'F4'], ['F3', 'A3', 'C4'], ['C4', 'E4', 'G4']].map((n) => S.chord(n, 2.5, SR)));
    S.run(a, S.repeat(prog, 2));
    const k = a.finalize().key;
    expect(['D minor', 'F major']).toContain(PITCH_CLASSES[k.tonicPc] + ' ' + k.mode);
  });

  it('needs evidence: 2 s of audio is not enough for a key', () => {
    const a = make('sample');
    const snaps = S.run(a, S.chord(['C4', 'E4', 'G4'], 2, SR));
    expect(last(snaps).key.status).not.toBe('ok');
  });

  it('silence → no key, no chord, no tempo', () => {
    const a = make('sample');
    S.run(a, S.silence(6, SR));
    const f = a.finalize();
    expect(f.key.status).not.toBe('ok');
    expect(f.timeline.length).toBe(0);
    expect(f.tempo.status).not.toBe('ok');
  });

  it('noise → no key, no chord; signal flagged noisy', () => {
    const a = make('sample');
    const snaps = S.run(a, S.whiteNoise(6, SR, 0.2));
    const f = a.finalize();
    expect(f.timeline.length).toBe(0);
    expect(f.key.status).not.toBe('ok');
    expect(snaps.slice(20).some((s) => s.signal.quality === 'noisy')).toBe(true);
  });

  it('clipping is flagged', () => {
    const a = make('sample');
    const snaps = S.run(a, S.hardClip(S.chord(['A3', 'C4', 'E4'], 3, SR), 6));
    expect(snaps.slice(5).some((s) => s.signal.quality === 'clip')).toBe(true);
  });
});

// ───────────────────────────── Tempo ─────────────────────────────
describe('tempo (DRUMS / SAMPLE)', () => {
  for (const bpm of [70, 90, 120, 140]) {
    it(`pulses at ${bpm} BPM → ${bpm} ± 0.5`, () => {
      const a = make('drums');
      S.run(a, S.pulses(bpm, 12, SR));
      const f = a.finalize();
      expect(f.tempo.status).toBe('ok');
      expect(Math.abs(f.tempo.bpm - bpm)).toBeLessThan(0.5);
      expect(f.tempo.regularity).toBeGreaterThan(0.8);
    });
  }

  it('87 BPM with off-beat hats stays 87 (not 174)', () => {
    const a = make('drums');
    S.run(a, S.pulses(87, 12, SR, { hats: true }));
    const f = a.finalize();
    expect(Math.abs(f.tempo.bpm - 87)).toBeLessThan(0.5);
    expect(Math.abs(f.tempo.double - 174)).toBeLessThan(1);
  });

  it('92 BPM through a simulated small speaker (HPF 200 Hz), quiet', () => {
    const a = make('drums', 'mpc');
    S.run(a, S.gain(S.highpass(S.pulses(92, 12, SR), 200, SR), 0.2));
    const f = a.finalize();
    expect(Math.abs(f.tempo.bpm - 92)).toBeLessThan(0.5);
  });

  it('noise only → no tempo', () => {
    const det = new OnsetDetector(SR, PROFILES.mpc);
    const sig = S.whiteNoise(10, SR, 0.2);
    for (let i = 0; i + 1024 <= sig.length; i += 256) det.process(sig.subarray(i, i + 1024), i / SR, false);
    const est = estimateTempo(det.envelope(), det.fps);
    expect(!est || est.confidence < 0.3).toBe(true);
  });
});
