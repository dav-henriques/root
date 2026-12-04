// Analysis worker: owns the single Essentia WASM instance and the Analyzer.
// Essentia's ES build embeds the WASM and compiles it synchronously — allowed in workers only.
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js';
import Essentia from 'essentia.js/dist/essentia.js-core.es.js';
import { Analyzer } from '../dsp/analyzer.js';

let essentia = null;
let analyzer = null;
let lastPost = 0;

function ensureEssentia() {
  if (!essentia) essentia = new Essentia(EssentiaWASM);
  return essentia;
}

function post(type, extra = {}) {
  self.postMessage({ type, snapshot: analyzer ? analyzer.snapshot() : null, ...extra });
}

self.onmessage = (e) => {
  const msg = e.data;
  try {
    switch (msg.type) {
      case 'init': {
        ensureEssentia();
        self.postMessage({ type: 'ready', version: essentia.version });
        break;
      }
      case 'start': {
        ensureEssentia();
        // Re-create when the sample rate changed; otherwise reuse buffers.
        if (!analyzer || analyzer.sr !== msg.sampleRate) {
          analyzer = new Analyzer({ essentia, sampleRate: msg.sampleRate, mode: msg.mode, profileId: msg.profile });
        } else {
          analyzer.setMode(msg.mode);
          analyzer.setProfile(msg.profile);
          analyzer.reset();
        }
        lastPost = 0;
        break;
      }
      case 'audio': {
        if (!analyzer) return;
        analyzer.push(msg.data);
        // DSP runs per block; UI updates are throttled to ~20 Hz.
        if (analyzer.time - lastPost >= 0.05) {
          lastPost = analyzer.time;
          post('snapshot');
        }
        break;
      }
      case 'clearTimeline':
        if (analyzer) {
          analyzer.chords.timeline = [];
          analyzer.chords.current = null;
        }
        break;
      case 'mode':
        if (analyzer) analyzer.setMode(msg.mode);
        break;
      case 'profile':
        if (analyzer) analyzer.setProfile(msg.profile);
        break;
      case 'finalize': {
        if (!analyzer) return self.postMessage({ type: 'final', snapshot: null });
        const snapshot = analyzer.finalize();
        self.postMessage({ type: 'final', snapshot });
        break;
      }
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message ? err.message : err) });
  }
};
