// Small radix-2 FFT with cached twiddles and windows. Reuses buffers: no allocation per frame.

const cache = new Map();

export class FFT {
  constructor(size) {
    if (size & (size - 1)) throw new Error('FFT size must be a power of two');
    this.size = size;
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
    this.mag = new Float32Array(size / 2 + 1);
    this.rev = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(size / 2);
    this.sin = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / size);
    }
    this.window = hann(size);
    // Sum of window / 2 → a full-scale sine produces magnitude ≈ 1 at its bin.
    let s = 0;
    for (let i = 0; i < size; i++) s += this.window[i];
    this.norm = 2 / s;
  }

  /** Windowed magnitude spectrum of `frame` (length = size). Returns the shared `mag` buffer. */
  magnitude(frame) {
    const { size, re, im, rev, window } = this;
    for (let i = 0; i < size; i++) {
      re[rev[i]] = frame[i] * window[i];
      im[rev[i]] = 0;
    }
    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1;
      const step = size / len;
      for (let i = 0; i < size; i += len) {
        for (let j = 0; j < half; j++) {
          const wr = this.cos[j * step];
          const wi = this.sin[j * step];
          const a = i + j;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
    const n = this.norm;
    for (let k = 0; k <= size / 2; k++) this.mag[k] = Math.hypot(re[k], im[k]) * n;
    return this.mag;
  }
}

export function hann(size) {
  const key = 'hann' + size;
  if (cache.has(key)) return cache.get(key);
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  cache.set(key, w);
  return w;
}
