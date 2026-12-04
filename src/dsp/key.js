// Global key estimation. Accumulates harmonic-weighted HPCP evidence over the session and asks
// Essentia's Key algorithm (profile 'bgate', polyphonic) for the best tonic/mode.
// Two accumulators: a decaying one for the live display (follows modulations slowly) and a
// non-decaying one for the end-of-session consolidation.

import { pcIndex } from './notes.js';

const MIN_EVIDENCE_SEC = 6; // a typical 2–4 bar loop needs to be heard at least once

export class KeyTracker {
  constructor(essentia, profile) {
    this.e = essentia;
    this.profile = profile;
    this.reset();
  }

  setProfile(p) {
    this.profile = p;
  }

  reset() {
    this.live = new Float64Array(12);
    this.total = new Float64Array(12);
    this.evidenceSec = 0;
    this.current = null; // {tonic, mode, ...}
    this.pending = null;
    this.pendingCount = 0;
  }

  /** @param hpcpA A-indexed HPCP (unitMax), weight ≈ frame loudness, dt seconds this frame covers */
  add(hpcpA, weight, dt) {
    const decay = Math.pow(0.5, dt / this.profile.keyHalfLifeSec);
    for (let i = 0; i < 12; i++) {
      this.live[i] = this.live[i] * decay + hpcpA[i] * weight;
      this.total[i] += hpcpA[i] * weight;
    }
    this.evidenceSec += dt;
  }

  estimate(acc) {
    let max = 0;
    for (let i = 0; i < 12; i++) max = Math.max(max, acc[i]);
    if (max <= 0) return null;
    const norm = Float32Array.from(acc, (v) => v / max);
    const vec = this.e.arrayToVector(norm);
    let res;
    try {
      res = this.e.Key(vec, 4, 12, 'temperley', 0.6, false, true, true);
    } finally {
      vec.delete();
    }
    if (!res || !res.key) return null;
    const tonicPc = pcIndex(res.key);
    if (tonicPc < 0) return null;
    return {
      tonicPc,
      mode: res.scale === 'minor' ? 'minor' : 'major',
      strength: res.strength,
      relative: res.firstToSecondRelativeStrength,
    };
  }

  /** Called ~1×/s. Applies evidence thresholds and hysteresis. */
  update() {
    if (this.evidenceSec < MIN_EVIDENCE_SEC) return this.snapshot('listening');
    const est = this.estimate(this.live);
    if (!est) return this.snapshot(this.current ? 'ok' : 'uncertain');
    const conf = confidenceOf(est, this.evidenceSec);
    const same = this.current && this.current.tonicPc === est.tonicPc && this.current.mode === est.mode;
    if (same) {
      this.current = { ...est, confidence: conf };
      this.pending = null;
      this.pendingCount = 0;
    } else if (conf >= 0.35 && est.relative >= 0.12) {
      const pendSame = this.pending && this.pending.tonicPc === est.tonicPc && this.pending.mode === est.mode;
      this.pending = est;
      this.pendingCount = pendSame ? this.pendingCount + 1 : 1;
      // First key needs 3 confirmations (≈3 s); replacing an established key needs 5.
      const needed = this.current ? 5 : 3;
      if (this.pendingCount >= needed) {
        this.current = { ...est, confidence: conf };
        this.pending = null;
        this.pendingCount = 0;
      }
    }
    if (!this.current) return this.snapshot(this.evidenceSec < 20 ? 'pending' : 'uncertain');
    return this.snapshot('ok');
  }

  finalize() {
    if (this.evidenceSec < MIN_EVIDENCE_SEC) return this.snapshot(this.current ? 'ok' : 'insufficient');
    const est = this.estimate(this.total);
    if (est) {
      const conf = confidenceOf(est, this.evidenceSec);
      if (conf >= 0.3) this.current = { ...est, confidence: conf };
    }
    return this.snapshot(this.current ? 'ok' : 'uncertain');
  }

  snapshot(status) {
    return {
      status,
      evidenceSec: this.evidenceSec,
      ...(this.current
        ? {
            tonicPc: this.current.tonicPc,
            mode: this.current.mode,
            confidence: this.current.confidence,
            strength: this.current.strength,
          }
        : {}),
    };
  }
}

function confidenceOf(est, evidenceSec) {
  // strength = correlation with the winning profile (≈0.4 weak … 0.9 strong)
  // relative = how far ahead of the runner-up (often small for relative major/minor)
  const s = clamp((est.strength - 0.35) / 0.5, 0, 1);
  const r = clamp(est.relative / 0.5, 0, 1);
  const t = clamp(evidenceSec / 10, 0.4, 1);
  return clamp((0.65 * s + 0.35 * r) * t, 0, 1);
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
