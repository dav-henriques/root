// Orchestrates all analysis for one listening session. Pure (no DOM, no Worker API) so it runs
// identically inside the Web Worker and in Node tests. Essentia is injected.
//
// Each task has its own window/hop:
//   tuner    4096 (8192 @ >60 kHz) / hop 1024   → ~45 updates/s
//   chroma   8192 / hop 4096                    → chords over a 1–1.25 s window, key over seconds
//   onsets   1024 / hop 256                     → tempo from 3–12 s (live) or up to 40 s (final)

import { getProfile } from './profiles.js';
import { SignalMeter } from './signal.js';
import { TonalFrameAnalyzer } from './chroma.js';
import { KeyTracker } from './key.js';
import { ChordTracker } from './chords.js';
import { OnsetDetector, estimateTempo, TempoTracker, gridLock, ONSET_FRAME, ONSET_HOP } from './tempo.js';
import { PitchTracker } from './pitch.js';
import { FFT } from './fft.js';

const RING = 1 << 17; // 131072 samples ≈ 2.7 s @ 48 kHz (longest frame is 8192)
const TONAL_FRAME = 8192;
const TONAL_HOP = 4096;

export class Analyzer {
  constructor({ essentia, sampleRate, mode = 'sample', profileId = 'mpc', a4 = 440 }) {
    this.e = essentia;
    this.sr = sampleRate;
    this.mode = mode;
    this.profile = getProfile(profileId);
    this.a4 = a4;
    this.ring = new Float32Array(RING);
    this.frameBufs = new Map();
    this.meter = new SignalMeter(sampleRate, this.profile);
    this.tonal = new TonalFrameAnalyzer(essentia, sampleRate, this.profile, TONAL_FRAME);
    this.key = new KeyTracker(essentia, this.profile);
    this.chords = new ChordTracker(this.profile);
    this.onsets = new OnsetDetector(sampleRate, this.profile);
    this.tempo = new TempoTracker(this.onsets.fps);
    this.pitch = new PitchTracker(sampleRate, this.profile, a4);
    this.flatFft = new FFT(2048);
    this.reset();
  }

  reset() {
    this.written = 0; // total samples received this session
    this.next = { tonal: TONAL_FRAME, onset: ONSET_FRAME, pitch: this.pitch.size, flat: 2048 };
    this.meter = new SignalMeter(this.sr, this.profile);
    this.key.reset();
    this.chords.reset();
    this.onsets.reset();
    this.tempo.reset();
    this.pitch.reset();
    this.displayChroma = new Float32Array(12);
    this.sessionChroma = new Float64Array(12);
    this.voicedSec = 0;
    this.keyState = { status: 'listening', evidenceSec: 0 };
    this.chordState = { status: 'listening' };
    this.tunerState = { status: 'none' };
    this.tempoState = { status: 'listening' };
    this.lastKeyEval = 0;
    this.lastTempoEval = 0;
    this.finalized = false;
  }

  setMode(mode) {
    this.mode = mode;
  }

  setProfile(id) {
    this.profile = getProfile(id);
    for (const m of [this.meter, this.tonal, this.key, this.chords, this.onsets, this.pitch]) m.setProfile(this.profile);
  }

  get time() {
    return this.written / this.sr;
  }

  push(block) {
    // Write into the ring.
    for (let i = 0; i < block.length; i++) this.ring[(this.written + i) & (RING - 1)] = block[i];
    this.written += block.length;
    this.meter.push(block);

    const m = this.mode;
    while (this.written >= this.next.flat) {
      const f = this.frame(this.next.flat, 2048);
      this.meter.pushSpectrum(this.flatFft.magnitude(f), 4, 900);
      this.next.flat += 2048;
    }
    if (m === 'instrument') {
      while (this.written >= this.next.pitch) {
        const f = this.frame(this.next.pitch, this.pitch.size);
        this.tunerState = this.pitch.process(f, frameDb(f) < this.profile.gateDb);
        this.next.pitch += 1024;
      }
    } else this.next.pitch = this.written + this.pitch.size;

    if (m === 'sample' || m === 'drums') {
      while (this.written >= this.next.onset) {
        const end = this.next.onset;
        const f = this.frame(end, ONSET_FRAME);
        // Gate on the frame's own level (aligned with the onset), not the smoothed meter.
        this.onsets.process(f, end / this.sr, frameDb(f) < this.profile.gateDb - 6);
        this.next.onset += ONSET_HOP;
      }
      if (this.time - this.lastTempoEval >= 0.5) {
        this.lastTempoEval = this.time;
        this.evalTempo(12);
      }
    } else this.next.onset = this.written + ONSET_FRAME;

    if (m === 'sample') {
      while (this.written >= this.next.tonal) {
        this.processTonal(this.next.tonal);
        this.next.tonal += TONAL_HOP;
      }
      if (this.time - this.lastKeyEval >= 1) {
        this.lastKeyEval = this.time;
        this.keyState = this.key.update();
      }
    } else this.next.tonal = this.written + TONAL_FRAME;
  }

  /** Copy the `size` samples ending at absolute index `end` into a reusable buffer. */
  frame(end, size) {
    let buf = this.frameBufs.get(size);
    if (!buf) this.frameBufs.set(size, (buf = new Float32Array(size)));
    const start = end - size;
    for (let i = 0; i < size; i++) buf[i] = this.ring[(start + i) & (RING - 1)];
    return buf;
  }

  processTonal(end) {
    const t = (end - TONAL_FRAME / 2) / this.sr;
    const dt = TONAL_HOP / this.sr;
    const frame = this.frame(end, TONAL_FRAME);
    const db = frameDb(frame);
    if (db < this.profile.gateDb || this.meter.quality === 'noisy') {
      this.chords.gap(t);
      this.chordState = this.chords.lastDecision;
      decay(this.displayChroma, 0.9);
      return;
    }
    const r = this.tonal.process(frame);
    if (!r) {
      this.chords.gap(t);
      return;
    }
    // Loudness weight (linear RMS, compressed) — louder frames count more, but not dominantly.
    const w = Math.pow(10, db / 40);
    this.key.add(r.keyHpcp, w, dt);
    this.chords.add(t, r.chordChroma, w);
    this.chordState = this.chords.evaluate(t);
    for (let i = 0; i < 12; i++) {
      this.displayChroma[i] = this.displayChroma[i] * 0.82 + r.chordChroma[i] * 0.18;
      this.sessionChroma[i] += r.chordChroma[i] * w;
    }
    this.voicedSec += dt;
  }

  evalTempo(seconds) {
    const env = this.onsets.envelope(seconds);
    const evidence = env.length / this.onsets.fps;
    if (evidence < 5) {
      this.tempoState = { status: 'detecting', evidenceSec: evidence };
      return;
    }
    const est = estimateTempo(env, this.onsets.fps);
    this.tempo.update(est);
    this.tempoState = this.tempoSnapshot(evidence);
  }

  tempoSnapshot(evidence) {
    const bpm = this.tempo.bpm;
    const recent = this.onsets.onsets.filter((o) => o.t > this.time - 8);
    if (bpm === null) return { status: 'detecting', evidenceSec: evidence };
    return {
      status: 'ok',
      bpm,
      confidence: this.tempo.confidence,
      half: bpm / 2,
      double: bpm * 2,
      regularity: gridLock(recent, bpm),
      evidenceSec: evidence,
    };
  }

  snapshot() {
    const recentOnsets = this.onsets.onsets
      .filter((o) => o.t > this.time - 6)
      .map((o) => ({ dt: this.time - o.t, s: o.s }));
    return {
      t: this.time,
      mode: this.mode,
      signal: this.meter.snapshot(),
      tuner: this.tunerState,
      key: this.keyState,
      chord: this.chordState,
      chroma: Array.from(this.displayChroma),
      timeline: this.chords.timelineSnapshot(),
      tempo: this.tempoState,
      onsets: recentOnsets,
      final: this.finalized,
    };
  }

  /** End of session: consolidate everything that has enough evidence. */
  finalize() {
    if (this.mode === 'sample') {
      this.keyState = this.key.finalize();
      this.chords.finalize(this.time);
      this.chordState = { status: this.chords.timeline.length ? 'done' : 'uncertain' };
      let max = 0;
      for (let i = 0; i < 12; i++) max = Math.max(max, this.sessionChroma[i]);
      if (max > 0) for (let i = 0; i < 12; i++) this.displayChroma[i] = this.sessionChroma[i] / max;
    }
    if (this.mode === 'sample' || this.mode === 'drums') {
      const env = this.onsets.envelope(40);
      const evidence = env.length / this.onsets.fps;
      const est = estimateTempo(env, this.onsets.fps);
      if (est && est.confidence >= 0.3) {
        const live = this.tempo.bpm;
        // The long window has the most evidence; only keep the live octave when the long-window
        // estimate is weaker than what the live tracker had.
        const octaveOf = live && [2, 0.5].find((r) => Math.abs(live * r - est.bpm) / est.bpm < 0.025);
        if (octaveOf && est.confidence < this.tempo.confidence * 0.9) this.tempo.bpm = est.bpm / octaveOf;
        else this.tempo.bpm = est.bpm;
        this.tempo.confidence = Math.max(est.confidence, live ? this.tempo.confidence : 0);
      }
      this.tempoState = evidence < 4 && this.tempo.bpm === null ? { status: 'insufficient', evidenceSec: evidence } : this.tempoSnapshot(evidence);
      if (this.tempoState.status === 'detecting') this.tempoState = { status: 'insufficient', evidenceSec: evidence };
    }
    if (this.mode === 'instrument' && this.tunerState.status === 'ok') this.tunerState = { ...this.tunerState, holding: true };
    this.finalized = true;
    return this.snapshot();
  }
}

function frameDb(f) {
  let s = 0;
  for (let i = 0; i < f.length; i++) s += f[i] * f[i];
  return 10 * Math.log10(s / f.length + 1e-18);
}

function decay(arr, f) {
  for (let i = 0; i < arr.length; i++) arr[i] *= f;
}
