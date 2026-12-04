// Deterministic synthetic test signals (development/test only — never shipped in the app).

let seed = 12345;
export function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
export const noiseSample = () => rand() * 2 - 1;

export const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const NAMES = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
export function noteFreq(name) {
  const m = name.match(/^([A-G]#?)(-?\d)$/);
  return midiFreq(NAMES[m[1]] + (Number(m[2]) + 1) * 12);
}

export function sine(freq, sec, sr, amp = 0.5) {
  const n = Math.round(sec * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

/** Harmonic tone (1/h amplitudes), optional first harmonic to skip (missing fundamental). */
export function tone(freq, sec, sr, { amp = 0.3, harmonics = 6, from = 1, decay = 0 } = {}) {
  const n = Math.round(sec * sr);
  const out = new Float32Array(n);
  const ph = rand() * Math.PI * 2;
  for (let h = from; h <= harmonics; h++) {
    const f = freq * h;
    if (f > sr / 2.2) break;
    const a = amp / h;
    for (let i = 0; i < n; i++) {
      const env = decay ? Math.exp(-decay * (i / sr)) : 1;
      out[i] += a * env * Math.sin((2 * Math.PI * f * i) / sr + ph * h);
    }
  }
  return out;
}

/** Chord: list of note names, each a harmonic tone; soft attack per chord. */
export function chord(notes, sec, sr, { amp = 0.12, harmonics = 6 } = {}) {
  const n = Math.round(sec * sr);
  const out = new Float32Array(n);
  for (const name of notes) {
    const t = tone(noteFreq(name), sec, sr, { amp, harmonics });
    for (let i = 0; i < n; i++) out[i] += t[i];
  }
  const att = Math.round(0.02 * sr);
  for (let i = 0; i < att && i < n; i++) out[i] *= i / att;
  for (let i = 0; i < att && i < n; i++) out[n - 1 - i] *= i / att;
  return out;
}

export function concat(...parts) {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function repeat(sig, times) {
  return concat(...Array.from({ length: times }, () => sig));
}

export function mix(a, b, gb = 1) {
  const n = Math.max(a.length, b.length);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (a[i] || 0) + (b[i] || 0) * gb;
  return out;
}

export function gain(sig, g) {
  return sig.map((v) => v * g);
}

export function hardClip(sig, g) {
  return sig.map((v) => Math.max(-1, Math.min(1, v * g)));
}

export function whiteNoise(sec, sr, amp = 0.1) {
  const n = Math.round(sec * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * noiseSample();
  return out;
}

export const silence = (sec, sr) => new Float32Array(Math.round(sec * sr));

/** Drum-like pulse train: kick body + noise click on every beat, softer hat on off-beats. */
export function pulses(bpm, sec, sr, { hats = false, amp = 0.6 } = {}) {
  const n = Math.round(sec * sr);
  const out = new Float32Array(n);
  const period = (60 / bpm) * sr;
  const hit = (start, a, bright) => {
    const len = Math.round(0.12 * sr);
    for (let i = 0; i < len && start + i < n; i++) {
      const t = i / sr;
      const fade = i > len - 240 ? (len - i) / 240 : 1;
      const body = Math.sin(2 * Math.PI * (60 + 90 * Math.exp(-t * 40)) * t) * Math.exp(-t * 25);
      const click = noiseSample() * Math.exp(-t * (bright ? 120 : 70));
      out[start + i] += fade * a * (bright ? click * 0.6 : body * 0.7 + click * 0.5);
    }
  };
  for (let k = 0; k * period < n; k++) {
    hit(Math.round(k * period), amp, false);
    if (hats) hit(Math.round((k + 0.5) * period), amp * 0.35, true);
  }
  return out;
}

/** Simulate a small speaker: 2nd-order high-pass (Butterworth) at fc. */
export function highpass(sig, fc, sr) {
  const w0 = (2 * Math.PI * fc) / sr;
  const q = Math.SQRT1_2;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const b0 = (1 + cos) / 2, b1 = -(1 + cos), b2 = (1 + cos) / 2;
  const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  const out = new Float32Array(sig.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < sig.length; i++) {
    const x = sig[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

/** Feed a signal to an Analyzer in worklet-sized blocks; collect snapshots every ~66 ms. */
export function run(analyzer, sig, block = 1024) {
  const snaps = [];
  let lastSnap = 0;
  for (let i = 0; i < sig.length; i += block) {
    analyzer.push(sig.subarray(i, Math.min(sig.length, i + block)));
    if (analyzer.time - lastSnap > 0.066) {
      lastSnap = analyzer.time;
      snaps.push(analyzer.snapshot());
    }
  }
  return snaps;
}
