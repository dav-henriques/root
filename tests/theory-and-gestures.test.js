import { describe, it, expect } from 'vitest';
import { scaleNotes, transposeNote, repitch, timeStretch, keyDistance } from '../src/theory/music.js';
import { PressController } from '../src/ui/press.js';

describe('music theory (Tonal.js)', () => {
  it('scales use sharps', () => {
    expect(scaleNotes('F#', 'minor')).toEqual(['F#', 'G#', 'A', 'B', 'C#', 'D', 'E']);
    expect(scaleNotes('C', 'major')).toEqual(['C', 'D', 'E', 'F', 'G', 'A', 'B']);
    expect(scaleNotes('A#', 'major')).toEqual(['A#', 'C', 'D', 'D#', 'F', 'G', 'A']);
  });

  it('transposition', () => {
    expect(transposeNote('F#', 3)).toBe('A');
    expect(transposeNote('A', -2)).toBe('G');
    expect(transposeNote('B', 1)).toBe('C');
    expect(transposeNote('C', 12)).toBe('C');
    expect(transposeNote('D#', -5)).toBe('A#');
  });

  it('RePitch: BPM × 2^(st/12)', () => {
    const r = repitch(87, 3);
    expect(r.bpm).toBeCloseTo(87 * Math.pow(2, 3 / 12), 6);
    expect(r.bpm).toBeCloseTo(103.46, 2);
    expect(r.speedPct).toBeCloseTo(18.92, 2);
    expect(repitch(90, -12).bpm).toBeCloseTo(45, 6);
    expect(repitch(90, 12).speedPct).toBeCloseTo(100, 6);
  });

  it('Time stretch: ratio and duration change', () => {
    const t = timeStretch(87, 92);
    expect(t.ratio).toBeCloseTo(92 / 87, 6);
    expect(t.durationPct).toBeCloseTo((87 / 92 - 1) * 100, 6); // ≈ −5.43 %
    expect(timeStretch(100, 50).durationPct).toBeCloseTo(100, 6);
  });

  it('key distance (shortest, via relative key when modes differ)', () => {
    expect(keyDistance('F#', 'minor', 'A', 'minor')).toEqual({ semitones: 3, viaRelative: false });
    expect(keyDistance('C', 'major', 'A', 'major').semitones).toBe(-3);
    expect(keyDistance('C', 'major', 'F#', 'major').semitones).toBe(6);
    expect(keyDistance('F#', 'minor', 'A', 'major')).toEqual({ semitones: 0, viaRelative: true });
    expect(keyDistance('A', 'minor', 'D', 'major').semitones).toBe(2); // D major ↔ B minor
  });
});

describe('listen button gestures', () => {
  function setup() {
    let t = 0;
    const log = [];
    const c = new PressController({ holdMs: 320, onStart: () => log.push('start'), onStop: () => log.push('stop'), now: () => t });
    return { c, log, advance: (ms) => (t += ms) };
  }

  it('tap starts a continuous session, second tap stops', () => {
    const { c, log, advance } = setup();
    c.down(); advance(120); c.up();
    expect(log).toEqual(['start']);
    expect(c.state).toBe('latched');
    advance(5000);
    c.down(); advance(90); c.up();
    expect(log).toEqual(['start', 'stop']);
    expect(c.state).toBe('idle');
  });

  it('press-and-hold listens only while held', () => {
    const { c, log, advance } = setup();
    c.down(); advance(400);
    expect(c.holding).toBe(true);
    advance(2000); c.up();
    expect(log).toEqual(['start', 'stop']);
  });

  it('starts immediately on press (no delay waiting to classify the gesture)', () => {
    const { c, log } = setup();
    c.down();
    expect(log).toEqual(['start']);
  });

  it('pointercancel during a hold stops; during a short press latches', () => {
    const a = setup();
    a.c.down(); a.advance(500); a.c.cancel();
    expect(a.log).toEqual(['start', 'stop']);
    const b = setup();
    b.c.down(); b.advance(50); b.c.cancel(); // e.g. permission sheet stole the touch
    expect(b.log).toEqual(['start']);
    expect(b.c.state).toBe('latched');
  });

  it('cancel while pressing a latched session keeps it running', () => {
    const { c, log, advance } = setup();
    c.down(); advance(100); c.up();
    c.down(); advance(30); c.cancel();
    expect(c.state).toBe('latched');
    expect(log).toEqual(['start']);
  });

  it('keyboard toggle and external reset', () => {
    const { c, log } = setup();
    c.toggle(); c.toggle();
    expect(log).toEqual(['start', 'stop']);
    c.toggle(); c.reset();
    expect(c.state).toBe('idle');
  });
});
