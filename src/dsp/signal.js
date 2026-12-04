// Signal level / quality tracking: RMS, peak, clipping, noise floor, spectral flatness.

const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-9));

export class SignalMeter {
  constructor(sampleRate, profile) {
    this.sr = sampleRate;
    this.profile = profile;
    this.blockRms = [];
    this.floorDb = -90;
    this.rmsDb = -120;
    this.peakDb = -120;
    this.clipEvents = 0; // decays
    this.flatness = 0;
    this.quality = 'silent';
  }

  setProfile(p) {
    this.profile = p;
  }

  /** Feed one block of samples (any length). */
  push(block) {
    let sum = 0;
    let peak = 0;
    let clipped = 0;
    for (let i = 0; i < block.length; i++) {
      const v = block[i];
      const a = v < 0 ? -v : v;
      sum += v * v;
      if (a > peak) peak = a;
      if (a >= 0.985) clipped++;
    }
    const rms = Math.sqrt(sum / Math.max(1, block.length));
    const db = toDb(rms);
    // Ballistics: fast attack, slower release.
    this.rmsDb = db > this.rmsDb ? db * 0.6 + this.rmsDb * 0.4 : db * 0.15 + this.rmsDb * 0.85;
    const pdb = toDb(peak);
    this.peakDb = pdb > this.peakDb ? pdb : this.peakDb - 0.8;
    // Clipping: several consecutive full-scale samples is the useful signal; count ratio.
    this.clipEvents = this.clipEvents * 0.9 + (clipped / block.length > 0.002 ? 1 : 0);

    // Noise floor: slowly-adapting 10th percentile of recent block levels.
    this.blockRms.push(db);
    if (this.blockRms.length > 160) this.blockRms.shift();
    if (this.blockRms.length >= 20) {
      const sorted = [...this.blockRms].sort((a, b) => a - b);
      this.floorDb = sorted[Math.floor(sorted.length * 0.1)];
    }
    this.quality = this.classify();
    return db;
  }

  /** Spectral flatness of a magnitude spectrum (0 tonal … 1 white noise). */
  pushSpectrum(mag, fromBin = 2, toBin = mag.length) {
    let logSum = 0;
    let sum = 0;
    let n = 0;
    for (let k = fromBin; k < toBin; k++) {
      const p = mag[k] * mag[k] + 1e-12;
      logSum += Math.log(p);
      sum += p;
      n++;
    }
    const f = Math.exp(logSum / n) / (sum / n);
    this.flatness = this.flatness * 0.8 + f * 0.2;
  }

  get silent() {
    return this.rmsDb < this.profile.gateDb;
  }

  classify() {
    const p = this.profile;
    if (this.rmsDb < p.gateDb) return 'silent';
    if (this.clipEvents > 1.5) return 'clip';
    if (this.rmsDb < p.lowDb) return 'low';
    // Noisy: broadband-flat spectrum and little headroom above the floor.
    if (this.flatness > 0.35 && this.rmsDb - this.floorDb < 10) return 'noisy';
    if (this.peakDb > -1) return 'hot';
    return 'good';
  }

  snapshot() {
    return {
      rmsDb: this.rmsDb,
      peakDb: this.peakDb,
      floorDb: this.floorDb,
      flatness: this.flatness,
      quality: this.quality,
    };
  }
}
