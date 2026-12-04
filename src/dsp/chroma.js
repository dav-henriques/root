// Tonal frame analysis: windowed FFT → Essentia SpectralPeaks → Essentia HPCP.
// Two HPCPs are computed per frame:
//   • keyHpcp   — harmonics = 4 (harmonic weighting, as in Essentia's KeyExtractor),
//                 A-indexed (Essentia's native orientation), fed to Essentia's Key.
//   • chordChroma — harmonics = 0 (only the peak's own pitch class), rotated to C-index,
//                 fed to ROOT's template chord classifier.
// Every Essentia vector created here is deleted before returning.

import { FFT } from './fft.js';

export class TonalFrameAnalyzer {
  constructor(essentia, sampleRate, profile, frameSize = 8192) {
    this.e = essentia;
    this.sr = sampleRate;
    this.profile = profile;
    this.frameSize = frameSize;
    this.fft = new FFT(frameSize);
    this.chordChroma = new Float32Array(12);
    this.keyHpcp = new Float32Array(12);
  }

  setProfile(p) {
    this.profile = p;
  }

  /**
   * @param {Float32Array} frame length = frameSize
   * @returns {{peaks:number, chordChroma:Float32Array, keyHpcp:Float32Array, mag:Float32Array}|null}
   */
  process(frame) {
    const e = this.e;
    const p = this.profile;
    const mag = this.fft.magnitude(frame);
    let max = 0;
    for (let k = 1; k < mag.length; k++) if (mag[k] > max) max = mag[k];
    if (max <= 1e-7) return null;

    const specVec = e.arrayToVector(mag);
    // Peaks within 60 dB of the frame's strongest bin; absolute floor avoids picking noise.
    const thr = Math.max(max * 1e-3, 1e-6);
    const peaks = e.SpectralPeaks(specVec, thr, p.chromaMaxHz, 80, p.chromaMinHz, 'magnitude', this.sr);
    const nPeaks = peaks.frequencies.size();
    let result = null;
    if (nPeaks >= 1) {
      const minHz = Math.max(25, p.chromaMinHz);
      const split = Math.max(p.bandSplitHz, minHz + 200);
      const hKey = e.HPCP(peaks.frequencies, peaks.magnitudes, true, split, 4, p.chromaMaxHz, false, minHz, false, 'unitMax', 440, this.sr, 12, 'squaredCosine', 1);
      // Chord chroma uses harmonic-suppressed peaks: overtones 3, 5, 6, 7 of a stronger lower
      // peak would otherwise add fifths / thirds / sevenths that are not played (B's 3rd
      // harmonic is F#, which turns a G triad into a fake Gmaj7).
      const freqs = e.vectorToArray(peaks.frequencies);
      const mags = e.vectorToArray(peaks.magnitudes);
      suppressHarmonics(freqs, mags);
      const fVec = e.arrayToVector(freqs);
      const mVec = e.arrayToVector(mags);
      const hChord = e.HPCP(fVec, mVec, true, split, 0, p.chromaMaxHz, false, minHz, false, 'unitMax', 440, this.sr, 12, 'squaredCosine', 1);
      fVec.delete();
      mVec.delete();
      const a = hKey.hpcp;
      const b = hChord.hpcp;
      if (a.size() === 12 && b.size() === 12) {
        for (let i = 0; i < 12; i++) {
          this.keyHpcp[i] = a.get(i);
          // Essentia index 0 = A → ROOT index 0 = C (C is 3 semitones above A).
          this.chordChroma[i] = b.get((i + 3) % 12);
        }
        result = { peaks: nPeaks, chordChroma: this.chordChroma, keyHpcp: this.keyHpcp, mag };
      }
      a.delete();
      b.delete();
    }
    peaks.frequencies.delete();
    peaks.magnitudes.delete();
    specVec.delete();
    return result;
  }
}

const HARMONICS = [3, 5, 6, 7];
const TOL = Math.pow(2, 35 / 1200) - 1; // ±35 cents

/** In place: attenuate peaks that are explained as overtones of a stronger lower peak. */
export function suppressHarmonics(freqs, mags) {
  const n = freqs.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => freqs[a] - freqs[b]);
  const orig = Float32Array.from(mags);
  for (let oi = 0; oi < n; oi++) {
    const i = order[oi];
    const f = freqs[i];
    let factor = 1;
    for (let oj = 0; oj < oi; oj++) {
      const j = order[oj];
      const ratio = f / freqs[j];
      for (const h of HARMONICS) {
        if (Math.abs(ratio / h - 1) < TOL && orig[j] > orig[i] * 1.15) {
          // Expected overtone level ≈ fundamental / h; remove that much (never below 15 %).
          const expected = orig[j] / h;
          factor = Math.min(factor, Math.max(0.15, 1 - expected / orig[i]));
        }
      }
    }
    mags[i] = orig[i] * factor;
  }
}

/** Rotate a C-indexed chroma into Essentia's A-indexed layout. */
export function cToA(chromaC) {
  const out = new Float32Array(12);
  for (let i = 0; i < 12; i++) out[(i + 3) % 12] = chromaC[i];
  return out;
}
