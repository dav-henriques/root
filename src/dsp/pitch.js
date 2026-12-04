// Monophonic pitch tracking for the chromatic tuner, built on Pitchy (McLeod Pitch Method).
// Adds: level gate, clarity threshold, octave-jump correction against recent history, fast
// note-change detection, and a "missing fundamental" check for small speakers.

import { PitchDetector } from 'pitchy';
import { FFT } from './fft.js';
import { describeFrequency, centsBetween } from './notes.js';

export class PitchTracker {
  constructor(sampleRate, profile, a4 = 440) {
    this.sr = sampleRate;
    this.size = sampleRate > 60000 ? 8192 : 4096; // ≥ 2 periods of ~25 Hz
    this.detector = PitchDetector.forFloat32Array(this.size);
    this.detector.minVolumeDecibels = -60;
    this.fft = new FFT(this.size);
    this.a4 = a4;
    this.setProfile(profile);
    this.reset();
  }

  setProfile(p) {
    this.profile = p;
    this.detector.clarityThreshold = Math.max(0.5, p.pitchClarity - 0.12);
  }

  reset() {
    this.history = []; // accepted frequencies
    this.smoothCents = null;
    this.state = { status: 'none' };
    this.lastMidi = null;
    this.midiCount = 0;
    this.misses = 0;
  }

  process(frame, silent) {
    if (silent) return this.miss('none');
    const [f0raw, clarity] = this.detector.findPitch(frame, this.sr);
    if (!(f0raw > 25 && f0raw < 4500) || clarity < this.profile.pitchClarity) return this.miss('unstable');
    let f0 = f0raw;

    // Octave correction against the median of recent accepted pitches.
    if (this.history.length >= 3) {
      const med = median(this.history);
      for (const r of [2, 0.5]) {
        if (Math.abs(centsBetween(f0, med * r)) < 45 && clarity < 0.97) {
          f0 = f0 / r;
          break;
        }
      }
    }

    let missingFundamental = false;
    if (this.profile.lowFundamentalHz && f0 < this.profile.lowFundamentalHz) {
      missingFundamental = this.fundamentalIsWeak(frame, f0);
      // Weak fundamental AND mediocre periodicity → don't name a note.
      if (missingFundamental && clarity < 0.93) return this.miss('unstable');
    }

    this.history.push(f0);
    if (this.history.length > 7) this.history.shift();
    this.misses = 0;

    const d = describeFrequency(f0, this.a4);
    if (d.midi === this.lastMidi) this.midiCount++;
    else {
      this.lastMidi = d.midi;
      this.midiCount = 1;
    }
    // Needle: smooth within a note, snap instantly on note change.
    const prevNote = this.state.status === 'ok' ? this.state.midi : null;
    if (prevNote !== d.midi || this.smoothCents === null) this.smoothCents = d.cents;
    else this.smoothCents = this.smoothCents * 0.55 + d.cents * 0.45;

    // Require two consecutive frames on the same note before showing it (rejects blips).
    if (this.midiCount < 2 && prevNote !== d.midi) {
      return this.state.status === 'ok' ? this.state : { status: 'unstable' };
    }
    this.state = {
      status: 'ok',
      freq: f0,
      midi: d.midi,
      note: d.name,
      octave: d.octave,
      cents: this.smoothCents,
      clarity,
      confidence: Math.min(1, (clarity - 0.8) / 0.18) * (missingFundamental ? 0.6 : 1),
      missingFundamental,
    };
    return this.state;
  }

  miss(status) {
    this.misses++;
    // Hold the last reading briefly (≈150 ms) so the display does not flicker.
    if (this.state.status === 'ok' && this.misses < 7) return { ...this.state, holding: true };
    this.state = { status };
    this.smoothCents = null;
    this.lastMidi = null;
    if (this.misses > 20) this.history.length = 0;
    return this.state;
  }

  // Energy at f0 vs strongest of harmonics 2..5 (all in a ±3 % band).
  fundamentalIsWeak(frame, f0) {
    const mag = this.fft.magnitude(frame);
    const binHz = this.sr / this.size;
    const bandMax = (f) => {
      const a = Math.max(1, Math.floor((f * 0.97) / binHz));
      const b = Math.min(mag.length - 1, Math.ceil((f * 1.03) / binHz));
      let m = 0;
      for (let k = a; k <= b; k++) m = Math.max(m, mag[k]);
      return m;
    };
    const fund = bandMax(f0);
    let harm = 0;
    for (let h = 2; h <= 5; h++) harm = Math.max(harm, bandMax(f0 * h));
    return fund < harm * 0.12; // ≈ −18 dB
  }
}

function median(a) {
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}
