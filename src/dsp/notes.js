// Pitch-class and frequency helpers. Sharps everywhere (C, C#, D …).

export const PITCH_CLASSES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function freqToMidi(freq, a4 = 440) {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/** Nearest equal-tempered note for a frequency. */
export function describeFrequency(freq, a4 = 440) {
  const exact = freqToMidi(freq, a4);
  const midi = Math.round(exact);
  const cents = (exact - midi) * 100;
  const pc = ((midi % 12) + 12) % 12;
  return {
    midi,
    pc,
    name: PITCH_CLASSES[pc],
    octave: Math.floor(midi / 12) - 1,
    cents,
  };
}

export function centsBetween(f, ref) {
  return 1200 * Math.log2(f / ref);
}

export const pcName = (pc) => PITCH_CLASSES[((pc % 12) + 12) % 12];

export function pcIndex(name) {
  const map = { Db: 1, Eb: 3, Gb: 6, Ab: 8, Bb: 10, Cb: 11, Fb: 4, 'E#': 5, 'B#': 0 };
  if (name in map) return map[name];
  return PITCH_CLASSES.indexOf(name);
}
