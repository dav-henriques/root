// Chord recognition: template matching on time-averaged chroma (C-indexed), with quality-specific
// evidence checks, ambiguity handling and hysteresis. Major/minor triads are favoured; extended
// and altered qualities must prove themselves with real energy on their characteristic tone.

import { pcName } from './notes.js';

export const QUALITIES = {
  maj: { intervals: [0, 4, 7], suffix: '', prior: 0.0 },
  min: { intervals: [0, 3, 7], suffix: 'm', prior: 0.0 },
  dim: { intervals: [0, 3, 6], suffix: 'dim', prior: -0.04 },
  aug: { intervals: [0, 4, 8], suffix: 'aug', prior: -0.05 },
  sus2: { intervals: [0, 2, 7], suffix: 'sus2', prior: -0.045 },
  sus4: { intervals: [0, 5, 7], suffix: 'sus4', prior: -0.04 },
  maj7: { intervals: [0, 4, 7, 11], suffix: 'maj7', prior: -0.015 },
  min7: { intervals: [0, 3, 7, 10], suffix: 'm7', prior: -0.015 },
  dom7: { intervals: [0, 4, 7, 10], suffix: '7', prior: -0.015 },
};

// Tone weights: root & third define the chord, fifth is often weak/omitted in samples.
const TONE_WEIGHT = [1.0, 1.0, 0.75, 0.85];

const TEMPLATES = [];
for (const [quality, q] of Object.entries(QUALITIES)) {
  for (let root = 0; root < 12; root++) {
    const t = new Float32Array(12);
    q.intervals.forEach((iv, i) => (t[(root + iv) % 12] = TONE_WEIGHT[i]));
    let n = 0;
    for (let i = 0; i < 12; i++) n += t[i] * t[i];
    n = Math.sqrt(n);
    for (let i = 0; i < 12; i++) t[i] /= n;
    TEMPLATES.push({ root, quality, t, intervals: q.intervals, prior: q.prior });
  }
}

export function chordLabel(root, quality) {
  return pcName(root) + QUALITIES[quality].suffix;
}

export function chordNotes(root, quality) {
  return QUALITIES[quality].intervals.map((iv) => pcName(root + iv));
}

/** Prepare chroma for matching: unit-max, mild compression, remove the noise floor. */
export function prepareChroma(chroma) {
  let max = 0;
  for (let i = 0; i < 12; i++) max = Math.max(max, chroma[i]);
  const out = new Float32Array(12);
  if (max <= 0) return { v: out, flat: 1 };
  const sorted = Array.from(chroma, (x) => x / max).sort((a, b) => a - b);
  const floor = sorted[3] * 0.85; // ~4th-lowest bin ≈ leakage/noise floor
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const x = Math.max(0, chroma[i] / max - floor) / (1 - floor + 1e-9);
    out[i] = Math.sqrt(x);
    sum += out[i];
  }
  // Flatness: how evenly the energy is spread (1 = all 12 bins equal).
  const flat = sum / 12;
  return { v: out, flat };
}

/** Rank chord candidates for a single chroma vector. */
export function classifyChroma(chroma) {
  const { v, flat } = prepareChroma(chroma);
  let norm = 0;
  for (let i = 0; i < 12; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm);
  if (norm === 0) return { candidates: [], flat: 1 };
  const results = [];
  for (const tp of TEMPLATES) {
    let dot = 0;
    for (let i = 0; i < 12; i++) dot += tp.t[i] * v[i];
    let score = dot / norm + tp.prior;
    score -= evidencePenalty(tp, v);
    results.push({ root: tp.root, quality: tp.quality, score });
  }
  results.sort((a, b) => b.score - a.score);
  return { candidates: results, flat, v };
}

// Extra requirements for non-triad qualities so they only win with real harmonic evidence.
function evidencePenalty(tp, v) {
  const r = tp.root;
  const at = (iv) => v[(r + iv) % 12];
  const root = at(0);
  switch (tp.quality) {
    case 'maj7':
    case 'dom7':
    case 'min7': {
      const seventh = at(tp.intervals[3]);
      const triadMean = (root + at(tp.intervals[1]) + at(7)) / 3;
      return seventh < 0.55 * triadMean ? 0.08 : 0;
    }
    case 'sus2':
    case 'sus4': {
      const thirds = Math.max(at(3), at(4));
      const sus = at(tp.quality === 'sus2' ? 2 : 5);
      return thirds > 0.35 * Math.max(root, at(7)) || sus < 0.5 * root ? 0.1 : 0;
    }
    case 'dim':
      return at(7) > 0.45 * at(6) ? 0.1 : 0;
    case 'aug':
      return at(7) > 0.45 * at(8) ? 0.1 : 0;
    default:
      return 0;
  }
}

const MIN_SCORE = 0.8;
const MIN_MARGIN = 0.012;

/** Turn ranked candidates into a decision (or null when unreliable). */
export function decide(candidates, flat) {
  if (!candidates.length || flat > 0.62) return { status: 'uncertain' };
  const best = candidates[0];
  if (best.score < MIN_SCORE) return { status: 'uncertain', best };
  // Runner-up that is a *different* harmony (not a subset/superset with the same root).
  const rival = candidates.find((c) => c !== best && !sameFamily(best, c));
  const margin = rival ? best.score - rival.score : 1;
  const confidence = clamp(((best.score - MIN_SCORE) / 0.15) * 0.6 + clamp(margin / 0.06, 0, 1) * 0.4, 0, 1);
  return {
    status: 'ok',
    root: best.root,
    quality: best.quality,
    label: chordLabel(best.root, best.quality),
    confidence,
    estimated: margin < MIN_MARGIN * 3 || confidence < 0.45,
    ambiguous: margin < MIN_MARGIN,
  };
}

function sameFamily(a, b) {
  if (a.root !== b.root) {
    // Am7 ⊃ C major and C6-ish: treat the relative 7th-chord/triad pairs as the same family.
    return false;
  }
  const tri = (q) => (q === 'maj' || q === 'dom7' || q === 'maj7' ? 'M' : q === 'min' || q === 'min7' ? 'm' : q);
  return tri(a.quality) === tri(b.quality);
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/**
 * Tracks the current chord over time and builds a de-duplicated timeline.
 * Times are seconds of analysed audio (not wall clock).
 */
export class ChordTracker {
  constructor(profile) {
    this.profile = profile;
    this.reset();
  }

  setProfile(p) {
    this.profile = p;
  }

  reset() {
    this.frames = []; // {t, chroma(Float32Array), w}
    this.current = null;
    this.candidate = null;
    this.candidateCount = 0;
    this.candidateSince = 0;
    this.silentSince = null;
    this.timeline = [];
    this.lastDecision = { status: 'listening' };
  }

  /** Add a frame of chord chroma (C-indexed) with weight; t = frame centre time (s). */
  add(t, chroma, weight) {
    this.frames.push({ t, chroma: Float32Array.from(chroma), w: weight });
    const win = this.profile.chordWindowSec;
    while (this.frames.length && this.frames[0].t < t - win) this.frames.shift();
  }

  /** Silence / unusable frame. */
  gap(t) {
    if (this.silentSince === null) this.silentSince = t;
    this.frames.length = 0;
    if (this.current && t - this.silentSince > 0.8) this.closeCurrent(this.silentSince);
    this.candidate = null;
    this.candidateCount = 0;
    this.lastDecision = { status: 'listening' };
  }

  windowChroma() {
    const acc = new Float32Array(12);
    let wsum = 0;
    for (const f of this.frames) {
      for (let i = 0; i < 12; i++) acc[i] += f.chroma[i] * f.w;
      wsum += f.w;
    }
    if (wsum > 0) for (let i = 0; i < 12; i++) acc[i] /= wsum;
    return acc;
  }

  /** Evaluate at time t (after add). Returns the displayed decision. */
  evaluate(t) {
    this.silentSince = null;
    const spanSec = this.frames.length ? t - this.frames[0].t : 0;
    if (this.frames.length < 3 || spanSec < this.profile.chordWindowSec * 0.45) {
      return (this.lastDecision = { status: 'listening' });
    }
    const { candidates, flat } = classifyChroma(this.windowChroma());
    const d = decide(candidates, flat);

    if (d.status !== 'ok') {
      this.candidate = null;
      this.candidateCount = 0;
      // Keep showing the current chord for a short while; mark uncertain after that.
      return (this.lastDecision = this.current ? { ...this.currentDecision(), holding: true } : d);
    }

    if (this.current && this.current.label === d.label) {
      this.current.end = t;
      this.current.confidence = Math.max(this.current.confidence * 0.9, d.confidence);
      this.current.estimated = this.current.estimated && d.estimated;
      this.candidate = null;
      this.candidateCount = 0;
      return (this.lastDecision = this.currentDecision());
    }

    if (this.candidate === d.label) {
      this.candidateCount++;
    } else {
      this.candidate = d.label;
      this.candidateCount = 1;
      this.candidateSince = t;
    }
    // Hysteresis: a new chord must win ≥3 consecutive evaluations (and be reasonably confident).
    const needed = this.current ? 3 : 2;
    if (this.candidateCount >= needed && d.confidence >= 0.25) {
      // The change happened roughly half a window before the candidate first won.
      const start = Math.max(0, this.candidateSince - this.profile.chordWindowSec * 0.5);
      if (this.current) this.closeCurrent(start);
      this.openChord(d, start, t);
      this.candidate = null;
      this.candidateCount = 0;
    }
    return (this.lastDecision = this.current ? this.currentDecision() : { status: 'uncertain' });
  }

  openChord(d, start, t) {
    const last = this.timeline[this.timeline.length - 1];
    // Same chord resumed after a short gap → extend instead of duplicating.
    if (last && last.label === d.label && start - last.end < 2) {
      last.end = t;
      this.current = last;
      return;
    }
    this.current = {
      label: d.label,
      root: d.root,
      quality: d.quality,
      notes: chordNotes(d.root, d.quality),
      start,
      end: t,
      confidence: d.confidence,
      estimated: d.estimated,
    };
    this.timeline.push(this.current);
  }

  closeCurrent(t) {
    if (!this.current) return;
    this.current.end = Math.max(this.current.start, Math.min(this.current.end, t));
    this.current = null;
  }

  currentDecision() {
    const c = this.current;
    return {
      status: 'ok',
      label: c.label,
      root: c.root,
      quality: c.quality,
      notes: c.notes,
      confidence: c.confidence,
      estimated: c.estimated,
    };
  }

  /** End-of-session consolidation: drop blips, merge neighbours. */
  finalize(t) {
    if (this.current) this.current.end = Math.max(this.current.end, t);
    const cleaned = [];
    for (const c of this.timeline) {
      if (c.end - c.start < 0.35) continue;
      const prev = cleaned[cleaned.length - 1];
      if (prev && prev.label === c.label) prev.end = c.end;
      else cleaned.push({ ...c });
    }
    this.timeline = cleaned;
    this.current = null;
    return this.timelineSnapshot();
  }

  timelineSnapshot() {
    return this.timeline.map((c) => ({
      label: c.label,
      root: c.root,
      quality: c.quality,
      notes: c.notes,
      start: c.start,
      dur: Math.max(0, c.end - c.start),
      estimated: c.estimated,
    }));
  }
}
