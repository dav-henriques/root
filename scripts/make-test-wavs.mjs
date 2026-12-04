// Dev-only: writes synthetic WAV files used to drive the app through Chrome's fake microphone.
import { writeFileSync } from 'node:fs';
import * as S from '../tests/signals.js';
const SR = 48000;
function wav(path, sig) {
  const n = sig.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(sig[i] * 32767))), 44 + i * 2);
  writeFileSync(path, buf);
}
const out = process.argv[2] || '/tmp/e2e';
const bar = 4 * 60 / 90;
const loop = S.concat(S.chord(['A3','C4','E4','G4'], bar, SR), S.chord(['D4','F4','A4','C5'], bar, SR), S.chord(['G3','B3','D4','F4'], bar, SR), S.chord(['C4','E4','G4','B4'], bar, SR));
const drums = S.pulses(90, loop.length / SR, SR, { amp: 0.35 });
wav(`${out}/sample.wav`, S.highpass(S.mix(loop, drums, 1), 160, SR).map((v) => v * 0.8));
wav(`${out}/a3.wav`, S.tone(220 * Math.pow(2, 12 / 1200), 6, SR, { amp: 0.35 }));
console.log('wavs written to', out);
