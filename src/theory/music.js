// Music theory helpers on top of Tonal.js (theory only — never used for audio detection).
import { Note, Scale, Interval } from 'tonal';
import { PITCH_CLASSES } from '../dsp/notes.js';

const sharp = (n) => {
  const c = Note.chroma(n);
  return c === undefined || Number.isNaN(c) ? null : PITCH_CLASSES[c];
};

/** Scale tones as sharps, e.g. ('F#','minor') → F# G# A B C# D E. */
export function scaleNotes(tonic, mode) {
  const s = Scale.get(`${tonic} ${mode === 'minor' ? 'minor' : 'major'}`);
  return s.notes.map(sharp);
}

/** Pitch classes (0–11) of the scale. */
export function scalePcs(tonic, mode) {
  return scaleNotes(tonic, mode).map((n) => PITCH_CLASSES.indexOf(n));
}

export function transposeNote(tonic, semitones) {
  const iv = Interval.fromSemitones(semitones);
  return sharp(Note.transpose(tonic, iv));
}

/** RePitch: speed and pitch change together (tape/varispeed behaviour). */
export function repitch(bpm, semitones) {
  const ratio = Math.pow(2, semitones / 12);
  return { ratio, bpm: bpm * ratio, speedPct: (ratio - 1) * 100 };
}

/** Time stretch: tempo changes, pitch preserved. */
export function timeStretch(bpm, targetBpm) {
  const ratio = targetBpm / bpm;
  return { ratio, durationPct: (bpm / targetBpm - 1) * 100, speedPct: (ratio - 1) * 100 };
}

/**
 * Shortest semitone move from one key to another, in (−6, +6].
 * If the modes differ, the target is first converted to its relative key in the source mode
 * (A major → F# minor), because a transposition cannot change the mode.
 */
export function keyDistance(fromTonic, fromMode, toTonic, toMode) {
  let target = Note.chroma(toTonic);
  let viaRelative = false;
  if (toMode && fromMode && toMode !== fromMode) {
    target = (target + (toMode === 'major' ? -3 : 3) + 12) % 12;
    viaRelative = true;
  }
  let d = (target - Note.chroma(fromTonic) + 12) % 12;
  if (d > 6) d -= 12;
  return { semitones: d, viaRelative };
}
