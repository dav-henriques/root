// Real-time log-frequency spectrum (Canvas 2D) from the microphone's AnalyserNode.
import { $, fitCanvas } from './util.js';

const F_MIN = 30;
const F_MAX = 16000;
const BANDS = 120;

export class SpectrumView {
  constructor() {
    this.canvas = $('#spectrumCanvas');
    this.low = $('#bandLow');
    this.mid = $('#bandMid');
    this.high = $('#bandHigh');
    this.analyser = null;
    this.data = null;
    this.vals = new Float32Array(BANDS);
    this.peaks = new Float32Array(BANDS);
    this.peakHold = new Float32Array(BANDS);
    this.bandLevels = [0, 0, 0];
    this.dirty = true;
  }

  setAnalyser(a, sampleRate) {
    this.analyser = a;
    this.sr = sampleRate;
    this.data = a ? new Float32Array(a.frequencyBinCount) : null;
  }

  /** Band edges in bins, cached per analyser. */
  edges() {
    if (this._edges && this._edgesFor === this.analyser) return this._edges;
    const n = this.analyser.frequencyBinCount;
    const binHz = this.sr / (2 * n);
    const e = [];
    for (let i = 0; i <= BANDS; i++) {
      const f = F_MIN * Math.pow(F_MAX / F_MIN, i / BANDS);
      e.push(Math.max(1, Math.min(n - 1, Math.round(f / binHz))));
    }
    this._edges = e;
    this._edgesFor = this.analyser;
    return e;
  }

  render(listening, dt) {
    const active = listening && this.analyser;
    if (active) {
      this.analyser.getFloatFrequencyData(this.data);
      const e = this.edges();
      const binHz = this.sr / (2 * this.analyser.frequencyBinCount);
      const bl = [0, 0, 0];
      const bc = [0, 0, 0];
      for (let i = 0; i < BANDS; i++) {
        let m = -140;
        const a = e[i], b = Math.max(e[i] + 1, e[i + 1]);
        for (let k = a; k < b; k++) m = Math.max(m, this.data[k]);
        // −100…−20 dB → 0…1, with gentle tilt so highs are not visually starved.
        const f = F_MIN * Math.pow(F_MAX / F_MIN, (i + 0.5) / BANDS);
        const tilt = 3 * Math.log2(f / 1000);
        const v = Math.max(0, Math.min(1, (m + tilt + 100) / 80));
        const cur = this.vals[i];
        this.vals[i] = v > cur ? cur + (v - cur) * 0.6 : cur + (v - cur) * 0.14;
        if (this.vals[i] >= this.peaks[i]) {
          this.peaks[i] = this.vals[i];
          this.peakHold[i] = 0.5;
        } else if ((this.peakHold[i] -= dt) <= 0) this.peaks[i] = Math.max(this.vals[i], this.peaks[i] - dt * 0.5);
        const band = f < 250 ? 0 : f < 4000 ? 1 : 2;
        bl[band] += this.vals[i];
        bc[band]++;
        void binHz;
      }
      for (let j = 0; j < 3; j++) this.bandLevels[j] += (bl[j] / bc[j] - this.bandLevels[j]) * 0.25;
      this.dirty = true;
    } else {
      let any = false;
      for (let i = 0; i < BANDS; i++) {
        this.vals[i] *= 0.9;
        this.peaks[i] *= 0.92;
        if (this.vals[i] > 0.002 || this.peaks[i] > 0.002) any = true;
      }
      for (let j = 0; j < 3; j++) this.bandLevels[j] *= 0.9;
      if (!any && !this.dirty) return;
      this.dirty = any;
    }
    this.low.style.transform = `scaleX(${this.bandLevels[0].toFixed(3)})`;
    this.mid.style.transform = `scaleX(${this.bandLevels[1].toFixed(3)})`;
    this.high.style.transform = `scaleX(${this.bandLevels[2].toFixed(3)})`;
    this.draw();
  }

  draw() {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const ctx = this.canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const padB = 18 * dpr;
    const top = 10 * dpr;
    const ph = h - padB - top;
    // Static grid + labels are rasterised once per canvas size and blitted.
    if (!this.grid || this.grid.width !== w || this.grid.height !== h) {
      this.grid = document.createElement('canvas');
      this.grid.width = w;
      this.grid.height = h;
      const g = this.grid.getContext('2d');
      g.font = `${9 * dpr}px ui-monospace, SF Mono, Menlo, monospace`;
      g.textAlign = 'center';
      for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
        const x = (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * w;
        g.fillStyle = f === 100 || f === 1000 || f === 10000 ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.035)';
        g.fillRect(Math.round(x), top, 1 * dpr, ph);
        g.fillStyle = 'rgba(235,235,245,0.38)';
        g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x, h - 5 * dpr);
      }
      for (const gy of [0.25, 0.5, 0.75]) {
        g.fillStyle = 'rgba(255,255,255,0.03)';
        g.fillRect(0, top + ph * gy, w, 1 * dpr);
      }
      this.fillGrad = ctx.createLinearGradient(0, top, 0, top + ph);
      this.fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.30)');
      this.fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    }
    ctx.drawImage(this.grid, 0, 0);
    // Curve
    const pts = [];
    for (let i = 0; i < BANDS; i++) pts.push([(i / (BANDS - 1)) * w, top + ph * (1 - this.vals[i])]);
    const path = new Path2D();
    path.moveTo(0, top + ph);
    path.lineTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      path.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    path.lineTo(w, top + ph);
    path.closePath();
    ctx.fillStyle = this.fillGrad;
    ctx.fill(path);
    const line = new Path2D();
    line.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      line.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = 1.4 * dpr;
    ctx.stroke(line);
    // Peak-hold ticks
    ctx.fillStyle = 'rgba(255, 45, 58, 0.9)';
    for (let i = 0; i < BANDS; i += 2) {
      if (this.peaks[i] < 0.04) continue;
      const x = (i / (BANDS - 1)) * w;
      ctx.fillRect(x - 1.5 * dpr, top + ph * (1 - this.peaks[i]) - 1 * dpr, 3 * dpr, 1.5 * dpr);
    }
  }

  summary() {
    const [l, m, hgh] = this.bandLevels;
    if (l + m + hgh < 0.02) return '—';
    const pct = (v) => String(Math.round(v * 100)).padStart(2, '0');
    return `L ${pct(l)} · M ${pct(m)} · H ${pct(hgh)}`;
  }
}
