// Transposition calculator (RePitch / Time Stretch) + Tap BPM.
import { gsap, d, Odometer } from './motion.js';
import { $, haptic, toast } from './util.js';
import { PITCH_CLASSES } from '../dsp/notes.js';
import { repitch, timeStretch, transposeNote, keyDistance } from '../theory/music.js';

const sign = (v, digits = 2) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(digits);

export class CalcView {
  constructor(prefs, onChange) {
    this.prefs = prefs;
    this.onChange = onChange;
    this.bpm = $('#calcBpm');
    this.root = $('#calcRoot');
    this.mode = $('#calcMode');
    this.target = $('#calcTarget');
    this.troot = $('#targetRoot');
    this.tmode = $('#targetMode');
    this.stOut = $('#stValue');
    this.results = $('#calcResults');
    this.hint = $('#calcHint');
    this.seg = $('#calcSeg');
    this.st = 0;
    for (const n of PITCH_CLASSES) {
      this.root.add(new Option(n, n));
      this.troot.add(new Option(n, n));
    }
    this.root.value = 'A';
    this.calc = prefs.calcMode || 'repitch';
    this.seg.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => {
        haptic('light');
        this.setCalc(b.dataset.calc, true);
      }),
    );
    const repeat = (el, delta) => {
      let timer;
      const step = () => this.setSemitones(this.st + delta);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        haptic('light');
        step();
        timer = setTimeout(function rep() {
          step();
          timer = setTimeout(rep, 90);
        }, 420);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => el.addEventListener(t, () => clearTimeout(timer)));
    };
    repeat($('#stDown'), -1);
    repeat($('#stUp'), +1);
    [this.bpm, this.root, this.mode, this.target].forEach((el) => el.addEventListener('input', () => this.compute()));
    [this.troot, this.tmode].forEach((el) => el.addEventListener('input', () => this.applyTargetKey()));
    this.setCalc(this.calc, false);
  }

  setCalc(mode, animate) {
    this.calc = mode;
    this.prefs.calcMode = mode;
    const btns = [...this.seg.querySelectorAll('button')];
    const active = btns.find((b) => b.dataset.calc === mode);
    btns.forEach((b) => b.classList.toggle('active', b === active));
    moveThumb(this.seg, active, animate);
    document.querySelectorAll('[data-for]').forEach((el) => (el.hidden = el.dataset.for !== mode));
    this.compute(animate);
    this.onChange?.();
  }

  setSemitones(v) {
    this.st = Math.max(-24, Math.min(24, v));
    this.stOut.textContent = (this.st > 0 ? '+' : '') + this.st;
    gsap.fromTo(this.stOut, { scale: 1.25 }, { scale: 1, duration: d(0.4), ease: 'elastic.out(1.2, 0.5)' });
    this.compute();
  }

  applyTargetKey() {
    if (!this.troot.value) return this.compute();
    const r = keyDistance(this.root.value, this.mode.value, this.troot.value, this.tmode.value);
    if (this.calc === 'repitch') this.setSemitones(r.semitones);
    this.viaRelative = r.viaRelative;
    this.compute();
  }

  /** Fill from analysis (BPM and/or key). */
  fill({ bpm, tonic, mode }) {
    if (bpm) {
      this.bpm.value = bpm.toFixed(1);
      if (!this.target.value || this.calc === 'repitch') this.target.value = bpm.toFixed(1);
    }
    if (tonic) {
      this.root.value = tonic;
      this.mode.value = mode;
    }
    [this.bpm, this.root].forEach((el) => gsap.fromTo(el, { boxShadow: 'inset 0 0 0 1px rgba(255,59,66,0.9), inset 0 4px 10px rgba(0,0,0,0.5)' }, { boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.07), inset 0 4px 10px rgba(0,0,0,0.5)', duration: d(1.2), ease: 'power2.out', clearProps: 'boxShadow' }));
    this.applyTargetKey();
  }

  compute(animate = true) {
    const bpm = parseFloat(this.bpm.value);
    const keyName = `${this.root.value} ${this.mode.value === 'minor' ? 'min' : 'maj'}`;
    let cells = [];
    let hint = '';
    if (!(bpm > 0)) {
      cells = [['—', '—'], ['—', '—'], ['—', '—']];
    } else if (this.calc === 'repitch') {
      const r = repitch(bpm, this.st);
      const newKey = `${transposeNote(this.root.value, this.st)} ${this.mode.value === 'minor' ? 'min' : 'maj'}`;
      cells = [
        ['NEW KEY', newKey],
        ['NEW BPM', r.bpm.toFixed(2)],
        ['SPEED', `${sign(r.speedPct)}<small>%</small>`],
      ];
      hint = `Set by hand on the MPC: <b>Warp → Pitch</b>, <b>${(this.st > 0 ? '+' : '') + this.st} st</b> — tempo and pitch move together (${keyName} → ${newKey}).${this.viaRelative && this.troot.value ? ' Target compared through its relative key.' : ''}`;
    } else {
      const tgt = parseFloat(this.target.value);
      if (tgt > 0) {
        const t = timeStretch(bpm, tgt);
        cells = [
          ['KEY', `${keyName}<small> kept</small>`],
          ['RATIO', `×${t.ratio.toFixed(4)}`],
          ['DURATION', `${sign(t.durationPct)}<small>%</small>`],
        ];
        hint = `Set by hand on the MPC: <b>Warp → Time Stretch</b>, target <b>${tgt.toFixed(1)} BPM</b> — pitch stays at ${keyName}.`;
      } else cells = [['KEY', keyName], ['RATIO', '—'], ['DURATION', '—']];
    }
    const html = cells.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    if (this.results.innerHTML !== html) {
      this.results.innerHTML = html;
      if (animate) gsap.fromTo(this.results.querySelectorAll('dd'), { y: 6, opacity: 0.2 }, { y: 0, opacity: 1, duration: d(0.4), ease: 'expo.out', stagger: 0.04 });
    }
    this.hint.innerHTML = hint;
    this.summaryText = cells[0][1] === '—' ? '—' : this.calc === 'repitch' ? `${(this.st > 0 ? '+' : '') + this.st} st · ${cells[1][1]} BPM` : `${cells[1][1]} · ${this.target.value} BPM`;
    this.onChange?.();
  }

  summary() {
    return (this.summaryText || '—').replace(/<[^>]+>/g, '');
  }
}

export function moveThumb(seg, btn, animate) {
  const thumb = seg.querySelector('.seg-thumb');
  if (!btn || !thumb) return;
  const x = btn.offsetLeft - 3;
  const w = btn.offsetWidth;
  if (animate) gsap.to(thumb, { x, width: w, duration: d(0.55), ease: 'elastic.out(1, 0.75)' });
  else gsap.set(thumb, { x, width: w });
}

export class TapView {
  constructor({ onUse }) {
    this.pad = $('#tapPad');
    this.rip = this.pad.querySelector('.tap-rip');
    this.label = this.pad.querySelector('.tap-label');
    this.odo = new Odometer($('#tapOdo'));
    this.meta = $('#tapMeta');
    this.use = $('#tapUse');
    this.taps = [];
    this.bpm = null;
    this.pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.tap(performance.now());
    });
    this.pad.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        this.tap(performance.now());
      }
    });
    this.use.addEventListener('click', () => {
      if (this.bpm) onUse(this.bpm);
    });
  }

  tap(now) {
    haptic('light');
    clearTimeout(this.idle);
    const last = this.taps[this.taps.length - 1];
    if (last && now - last > 2500) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 9) this.taps.shift();
    // Pad animation: press, ripple, label kick.
    gsap.fromTo(this.pad, { scale: 0.955 }, { scale: 1, duration: d(0.5), ease: 'elastic.out(1.1, 0.4)', overwrite: true });
    gsap.fromTo(this.rip, { scale: 0.4, opacity: 0.85 }, { scale: 9, opacity: 0, duration: d(0.7), ease: 'expo.out', overwrite: true });
    gsap.fromTo(this.label, { color: '#ff474d' }, { color: '#a3a3a8', duration: d(0.5), ease: 'power2.out', overwrite: true });

    if (this.taps.length >= 2) {
      const iv = [];
      for (let i = 1; i < this.taps.length; i++) iv.push(this.taps[i] - this.taps[i - 1]);
      // Reject outliers (>25 % from the median), average the rest.
      const med = iv.slice().sort((a, b) => a - b)[Math.floor(iv.length / 2)];
      const good = iv.filter((v) => Math.abs(v - med) / med < 0.25);
      const mean = good.reduce((a, b) => a + b, 0) / good.length;
      const bpm = 60000 / mean;
      if (bpm >= 30 && bpm <= 300) {
        this.bpm = bpm;
        this.odo.set(bpm.toFixed(1));
        this.use.disabled = false;
      }
    }
    this.meta.textContent = `${this.taps.length} tap${this.taps.length === 1 ? '' : 's'}`;
    this.pad.closest('.module').querySelector('.tap-read').classList.remove('stale');
    // Auto-reset after inactivity (value stays visible, dimmed).
    this.idle = setTimeout(() => {
      this.taps = [];
      this.meta.textContent = this.bpm ? 'reset · tap to restart' : '0 taps';
      gsap.to($('#tapOdo'), { opacity: 0.45, duration: d(0.6) });
    }, 2500);
    gsap.to($('#tapOdo'), { opacity: 1, duration: d(0.15) });
  }

  summary() {
    return this.bpm ? `${this.bpm.toFixed(1)} BPM` : '—';
  }
}
