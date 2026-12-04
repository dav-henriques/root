// Rhythm analysis: log-compressed spectral-flux onset envelope → generalized autocorrelation →
// comb-scored tempo grid (0.05 BPM resolution) with half/double-time disambiguation.

import { FFT } from './fft.js';

export const ONSET_FRAME = 1024;
export const ONSET_HOP = 256;

export class OnsetDetector {
  constructor(sampleRate, profile, maxSeconds = 40) {
    this.sr = sampleRate;
    this.fps = sampleRate / ONSET_HOP;
    this.fft = new FFT(ONSET_FRAME);
    this.prevLog = new Float32Array(ONSET_FRAME / 2 + 1);
    this.maxLen = Math.ceil(maxSeconds * this.fps);
    this.env = new Float32Array(this.maxLen);
    this.len = 0; // samples written in total
    this.onsets = []; // {t, s}
    this.setProfile(profile);
  }

  setProfile(p) {
    this.profile = p;
    const binHz = this.sr / ONSET_FRAME;
    this.k0 = Math.max(1, Math.floor(p.onsetMinHz / binHz));
    this.k1 = Math.min(ONSET_FRAME / 2, Math.ceil(p.onsetMaxHz / binHz));
  }

  reset() {
    this.prevLog.fill(0);
    this.len = 0;
    this.onsets = [];
  }

  /** Process one frame; `silent` frames contribute zero novelty. Returns the novelty value. */
  process(frame, t, silent) {
    const mag = this.fft.magnitude(frame);
    let flux = 0;
    for (let k = this.k0; k <= this.k1; k++) {
      const l = Math.log1p(1000 * mag[k]);
      const d = l - this.prevLog[k];
      if (d > 0) flux += d;
      this.prevLog[k] = l;
    }
    flux /= this.k1 - this.k0 + 1;
    if (silent) flux = 0;
    this.env[this.len % this.maxLen] = flux;
    this.len++;
    this.pickOnset(t);
    return flux;
  }

  /** Envelope as a contiguous array of the last `seconds` (oldest first). */
  envelope(seconds = Infinity) {
    const n = Math.min(this.len, this.maxLen, Math.floor(seconds * this.fps));
    const out = new Float32Array(n);
    const start = this.len - n;
    for (let i = 0; i < n; i++) out[i] = this.env[(start + i) % this.maxLen];
    return out;
  }

  // Peak picking on the envelope with a delay of `W` frames (adaptive threshold).
  pickOnset(t) {
    const W = 4;
    const M = 16;
    if (this.len < 2 * M) return;
    const idx = this.len - 1 - W;
    const at = (i) => this.env[((i % this.maxLen) + this.maxLen) % this.maxLen];
    const v = at(idx);
    for (let i = idx - W; i <= idx + W; i++) if (i !== idx && at(i) > v) return;
    let mean = 0;
    for (let i = idx - M; i <= idx + W; i++) mean += at(i);
    mean /= M + W + 1;
    if (v < mean * 1.5 + 0.004) return;
    const tOn = t - W / this.fps;
    const last = this.onsets[this.onsets.length - 1];
    if (last && tOn - last.t < 0.06) return;
    this.onsets.push({ t: tOn, s: v });
    if (this.onsets.length > 400) this.onsets.shift();
  }
}

/**
 * Estimate tempo from an onset envelope.
 * @returns {{bpm:number, confidence:number, periodicity:number}|null}
 */
export function estimateTempo(env, fps, { minBpm = 50, maxBpm = 220 } = {}) {
  const n = env.length;
  if (n < fps * 3) return null;
  // Remove slow trend (moving average ≈ 0.4 s), half-wave rectify.
  const w = Math.max(3, Math.round(fps * 0.4));
  const x = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += env[i];
    if (i >= w) acc -= env[i - w];
    const m = acc / Math.min(i + 1, w);
    x[i] = Math.max(0, env[i] - m);
  }
  let energy = 0;
  for (let i = 0; i < n; i++) energy += x[i] * x[i];
  if (energy < 1e-9) return null;

  const lagMax = Math.min(n - 1, Math.ceil((60 / minBpm) * fps * 4) + 2);
  const ac = new Float32Array(lagMax + 1);
  for (let lag = 0; lag <= lagMax; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += x[i] * x[i - lag];
    ac[lag] = s / (n - lag); // unbiased
  }
  const ac0 = ac[0] || 1;
  for (let i = 0; i <= lagMax; i++) ac[i] /= ac0;

  const acAt = (lag) => {
    if (lag >= lagMax) return 0;
    const i = Math.floor(lag);
    const f = lag - i;
    return ac[i] * (1 - f) + ac[i + 1] * f;
  };
  // Local max around a lag (tolerates small tempo drift / quantization).
  const acPeak = (lag) => Math.max(acAt(lag - 1), acAt(lag), acAt(lag + 1));

  const score = (bpm) => {
    const T = (60 / bpm) * fps;
    let s = 0;
    let wsum = 0;
    for (let k = 1; k <= 4; k++) {
      if (k * T >= lagMax) break;
      const wk = 1 / Math.sqrt(k);
      s += wk * acAt(k * T);
      wsum += wk;
    }
    if (!wsum) return -1;
    s /= wsum;
    // A pulse as strong as the beat at half the period → the beat is probably twice as fast.
    // (Threshold is high: 8th-note hats under a quarter-note beat are normal, not double time.)
    const main = acPeak(T);
    const half = acPeak(T / 2);
    if (half > 0.85 * main) s -= 0.5 * (half - 0.85 * main) + 0.03;
    // A strong pulse at a third of the period → this candidate groups a faster pulse in threes
    // (e.g. 58 BPM from a 174 BPM pulse); ternary beat-level groupings are rarely the answer.
    const third = acPeak(T / 3);
    if (third > 0.6 * main) s -= 0.5 * (third - 0.6 * main) + 0.03;
    // Very mild preference for typical tempi (does not override clear evidence).
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 105) / 1.4, 2));
    return s * (0.92 + 0.08 * prior);
  };

  let best = -Infinity;
  let bestBpm = 0;
  const scores = [];
  for (let b = minBpm; b <= maxBpm; b += 0.25) {
    const s = score(b);
    scores.push(s);
    if (s > best) {
      best = s;
      bestBpm = b;
    }
  }
  // Refine around the best to 0.02 BPM.
  for (let b = bestBpm - 0.5; b <= bestBpm + 0.5; b += 0.02) {
    const s = score(b);
    if (s > best) {
      best = s;
      bestBpm = b;
    }
  }
  const sorted = scores.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const periodicity = acPeak((60 / bestBpm) * fps);
  const confidence = Math.max(0, Math.min(1, ((best - median) / 0.25) * 0.6 + periodicity * 0.4));
  return { bpm: bestBpm, confidence, periodicity };
}

/**
 * Tracks a stable BPM across repeated estimates by majority vote over the recent estimates:
 * isolated octave slips (×2, ×½, ×⅔) are out-voted instead of flipping the display.
 */
export class TempoTracker {
  constructor(fps) {
    this.fps = fps;
    this.reset();
  }

  reset() {
    this.bpm = null;
    this.confidence = 0;
    this.recent = []; // {bpm, confidence}
  }

  update(est) {
    if (!est || est.confidence < 0.3) return;
    this.recent.push(est);
    if (this.recent.length > 8) this.recent.shift();
    // Cluster estimates within 2 %.
    const clusters = [];
    for (const e of this.recent) {
      const c = clusters.find((k) => rel(k.center, e.bpm) < 0.02);
      if (c) {
        c.items.push(e);
        c.center = c.items.reduce((s, x) => s + x.bpm, 0) / c.items.length;
      } else clusters.push({ center: e.bpm, items: [e] });
    }
    const score = (c) => c.items.length + c.items.reduce((s, x) => s + x.confidence, 0) * 0.25;
    clusters.sort((a, b) => score(b) - score(a));
    const top = clusters[0];
    if (top.items.length < 2) return;
    const cur = this.bpm !== null ? clusters.find((k) => rel(k.center, this.bpm) < 0.02) : null;
    // Switch interpretation only when the new cluster clearly dominates.
    if (cur && cur !== top && score(top) < score(cur) + 1) return;
    const lastItems = top.items.slice(-3);
    this.bpm = lastItems.reduce((s, x) => s + x.bpm, 0) / lastItems.length;
    this.confidence = lastItems.reduce((s, x) => s + x.confidence, 0) / lastItems.length;
  }
}

const rel = (a, b) => Math.abs(a - b) / Math.max(a, b);

/**
 * How tightly onsets lock to a beat grid: mean resultant length of onset phases for grids of
 * one beat and half a beat (0 = scattered, 1 = perfectly on grid). Strength-weighted.
 */
export function gridLock(onsets, bpm) {
  if (!bpm || onsets.length < 6) return null;
  const T = 60 / bpm;
  let best = 0;
  for (const s of [T, T / 2]) {
    let c = 0;
    let sn = 0;
    let w = 0;
    for (const o of onsets) {
      const ph = (2 * Math.PI * (o.t % s)) / s;
      c += o.s * Math.cos(ph);
      sn += o.s * Math.sin(ph);
      w += o.s;
    }
    best = Math.max(best, Math.hypot(c, sn) / w);
  }
  return best;
}
