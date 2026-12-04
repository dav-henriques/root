# ROOT — Mobile Companion for MPC Sample

ROOT is a PWA that listens to your sampler through the phone's microphone and shows the **key, scale, pitch classes, current chord, chord progression, BPM, onsets and tuning**. It all runs on the device: no backend, no uploads, no recording. Sound reaches the phone only through the air.

## Run

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN with --host)
npm test           # 55 analysis/theory/gesture tests on synthetic signals
npm run build      # static output in dist/
npm run preview    # serve dist/ locally
```

> **The microphone needs HTTPS.** Browsers only expose it on `https://` or `localhost`. To test on an iPhone during development, use a tunnel with HTTPS (e.g. `cloudflared tunnel --url http://localhost:5173`) or a local certificate.

## Publish (conventional hosting)

1. `npm run build`
2. Upload **the contents of `dist/`** to the domain (root or a subfolder: `base: './'` makes every path relative).
3. Requirements on the server:
   - HTTPS active.
   - `.webmanifest` served as `application/manifest+json`. On Apache, add `AddType application/manifest+json .webmanifest` to the `.htaccess`.
   - Do not cache `sw.js` aggressively (ideally `Cache-Control: no-cache` on that file). Everything else under `assets/` carries a hash and can be cached forever.
4. On the iPhone: open in Safari → Share → **Add to Home Screen**. After the first load it works offline, because the Essentia WASM, the workers and the worklet are all precached.

## Architecture

```
Mic → getUserMedia (EC/NS/AGC off when possible, verified with getSettings())
    → AudioContext (real sample rate, never assumed)
    → AudioWorklet (blocks of 2048) ──► main thread ──► Analysis Worker
    → AnalyserNode (spectrum + waveform of the button)       │
    → Gain 0 → destination (never plays the mic back)        ▼
                                          Analyzer (src/dsp/analyzer.js)
                                          ├─ SignalMeter   level, clipping, noise floor, flatness
                                          ├─ PitchTracker  Pitchy (MPM) 4096/hop 1024
                                          ├─ Tonal         FFT 8192 → Essentia SpectralPeaks → Essentia HPCP
                                          │   ├─ KeyTracker   Essentia Key ('temperley') on accumulated HPCP
                                          │   └─ ChordTracker ROOT templates (9 qualities) + hysteresis
                                          └─ Onsets/Tempo  log spectral flux 1024/hop 256 → autocorrelation
```

- **Separate windows per task:** tuner ~45 updates/s; chords over a window of 1–1.25 s; key and BPM accumulate for several seconds (the key needs ≥ 6 s and 3 confirmations).
- **Stability:** hysteresis on every result, a majority vote over BPM estimates (absorbs ×2/×½/×⅔ slips), octave correction in the tuner, silence/noise rejection and confidence thresholds. When the evidence is not there, the app says so ("Not enough audio", "Uncertain chord", "No stable pitch") and makes nothing up.
- **Chords:** Essentia's chord detector only covers major/minor triads, so ROOT uses its own template classifier over Essentia's HPCP. 7ths, sus, dim and aug only win when their characteristic note has real energy. Before the chroma is computed, overtones 3/5/6/7 are attenuated, because otherwise B's 3rd harmonic (F#) turns G into "Gmaj7".
- **Augmented chords are symmetric.** Without a bass reference, Caug = Eaug = G#aug, and the app shows one of the three.
- **Mode = processing:** SAMPLE runs chroma + key + chords + tempo. INSTRUMENT runs only the tuner. DRUMS runs only onsets/tempo. Nothing is computed and then merely hidden.
- **MPC Speaker profile:** harmonic analysis is limited to ≥130 Hz and onset detection to ≥120 Hz. The signal is not filtered destructively: the profile only chooses which spectral peaks count. Accumulation runs longer because loops repeat. In the tuner, low notes whose fundamental is missing are flagged ("estimated from harmonics") or rejected. Akai publishes only "3 W built-in speaker" with no response curve, so **every value marked `FIELD` in `src/dsp/profiles.js` is a starting point** to be calibrated.

## Tests performed

| Area | Test (synthetic signals, `tests/`) | Result |
|---|---|---|
| Tuner | 440 Hz sine; E2, A3, C5, E6, F#3 with harmonics; +15/−30/+42 ¢; 44.1 kHz | ✅ error < 3 ¢ |
| Tuner | silence, white noise, 808 A1 without fundamental (MPC profile) | ✅ no false note |
| Chords | C, Am, F#m, D, G, A#; Cmaj7, Dm7, G7, Am7; Bdim, aug, Dsus2, Dsus4 | ✅ |
| Chords | Am7→Dm7→G7→Cmaj7 ×2 (no duplicates, correct durations); −30/−6 dB; simulated speaker (HPF 200 Hz); bright 10-harmonic triad | ✅ |
| Key | G major, F# minor, ii-V-I in C with drums through a speaker (live and final), D minor/F major, insufficient evidence | ✅ |
| Signal | silence, noise (flagged *noisy*), saturated audio (flagged *clip*) | ✅ |
| Tempo | pulses at 70, 90, 120, 140 BPM (±0.5); 87 with off-beat hats stays 87; 92 quiet through a speaker; noise → nothing | ✅ |
| Theory | sharp-named scales, transposition, RePitch `BPM×2^(st/12)`, Time Stretch, key distance (with relative key) | ✅ |
| Button | tap = continuous session; hold = listen while held; pointercancel; keyboard | ✅ |
| E2E | Real app in headless Chrome, fake microphone fed by WAV (`scripts/e2e.mjs`): Am7–Dm7–G7–Cmaj7 at 90 BPM through HPF → **C major, 89.9 BPM, correct progression**. A3 +12 ¢ → **A3 221.5 Hz +12 ¢**. Hold gesture ok, zero console errors | ✅ |

Test signals exist only in `tests/` and `scripts/`. None of them go into the app's build.

### Still to validate on an iPhone + real MPC Sample

- Safari's real behavior with `echoCancellation/noiseSuppression/autoGainControl: false` (the strip shows `RAW`, `AGC ON` or `AGC ?`).
- Calibration of the `FIELD` values (gate, frequency limits) with the MPC's speaker at different volumes and distances (start at ~20–40 cm).
- Bass/808 through the internal speaker, samples with heavy vinyl noise, and loops with swing (grid lock).
- Interruptions: phone calls, Siri, switching apps, locking the screen (the session ends and keeps the results).
- Screen Wake Lock in standalone PWA mode (iOS 16.4+), and the haptic feedback (iOS 18 via `switch`).
- Performance and battery on older iPhones (the worker loads ~2.5 MB of WASM once).

## Licenses

- **Essentia.js is AGPL-3.0.** Publishing an app that includes it means offering the source code of that app under a compatible license (for example, a public repository linked from the site). If that is not acceptable, the Essentia parts (`src/dsp/chroma.js`, `src/dsp/key.js`) would have to be replaced with your own implementation.
- Pitchy (MIT), Tonal (MIT), GSAP (free standard license), Lucide (ISC).

## Structure

```
src/audio/   engine.js (state machine, mic, wake lock, interruptions) · capture.worklet.js · analysis.worker.js
src/dsp/     analyzer, chroma (Essentia), key (Essentia), chords, tempo, pitch (Pitchy), signal, profiles, fft, notes
src/theory/  music.js (Tonal.js: scales, transposition, RePitch/Stretch)
src/ui/      listen button, modules (collapse/Flip), views, spectrum, calculator/tap, sessions, motion (GSAP)
tests/       synthetic signals + tests (vitest)
scripts/     icons, test WAVs, headless-Chrome E2E
```
