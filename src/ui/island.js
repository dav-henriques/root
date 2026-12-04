// Live Island — a Dynamic Island-style capsule in the top bar. It appears once the large title
// has scrolled away and there is something to show (listening or results), summarises the
// analysis in one line, expands on tap, and a second tap scrolls back to the top.
import { gsap, d, reduced } from './motion.js';
import { haptic } from './util.js';

const LABELS = {
  sample: ['Key', 'BPM', 'Chord'],
  instrument: ['Note', 'Cents', 'Hz'],
  drums: ['BPM', 'Grid', 'Onsets'],
};

export class LiveIsland {
  constructor({ el, title }) {
    this.el = el;
    this.title = title;
    this.compact = el.querySelector('.li-compact');
    this.expandedEl = el.querySelector('.li-expanded');
    this.segs = [...el.querySelectorAll('.li-seg')];
    this.seps = [...el.querySelectorAll('.li-sep')];
    this.big = [...el.querySelectorAll('[data-x]')];
    this.labels = [...el.querySelectorAll('.li-col small')];
    this.time = el.querySelector('.li-time');
    this.dots = [...el.querySelectorAll('.li-dot')];
    this.navShown = false;
    this.active = false; // listening or has results
    this.visible = false;
    this.expanded = false;
    this.values = ['—', '—', '—'];
    this.mode = 'sample';
    el.addEventListener('click', () => this.onTap());
    window.addEventListener('scroll', () => this.expanded && this.collapse(), { passive: true });
  }

  onTap() {
    haptic('light');
    if (!this.expanded) return this.expand();
    this.collapse();
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }

  setNavShown(v) {
    this.navShown = v;
    this.sync();
  }

  /** values: 3 short strings; live: listening right now. */
  update({ mode, values, live, active, time }) {
    this.mode = mode;
    this.active = active;
    this.dots.forEach((dt) => dt.classList.toggle('live', !!live));
    if (time !== undefined) this.time.textContent = time;
    const labels = LABELS[mode] || LABELS.sample;
    this.labels.forEach((l, i) => (l.textContent = labels[i]));
    let changed = false;
    values.forEach((v, i) => {
      v = v || '—';
      if (this.values[i] !== v) {
        this.values[i] = v;
        changed = true;
        this.setText(this.segs[i], v);
        this.setText(this.big[i], v);
      }
    });
    // Hide empty trailing segments in the compact pill.
    this.segs.forEach((s, i) => {
      const show = i === 0 || this.values[i] !== '—';
      s.hidden = !show;
      if (this.seps[i - 1]) this.seps[i - 1].hidden = !show;
    });
    this.sync();
    if (changed && this.visible && !this.expanded) this.resize();
  }

  setText(el, text) {
    if (el.textContent === text) return;
    el.textContent = text;
    if (!this.visible || reduced) return;
    gsap.fromTo(el, { opacity: 0, y: 5 }, { opacity: 1, y: 0, duration: d(0.3), ease: 'power3.out', overwrite: true });
  }

  sync() {
    const want = this.navShown && this.active;
    if (want === this.visible) return;
    this.visible = want;
    gsap.killTweensOf([this.el, this.title]);
    if (want) {
      this.el.hidden = false;
      this.collapseInstant();
      gsap.to(this.title, { autoAlpha: 0, scale: 0.8, duration: d(0.18), ease: 'power2.in' });
      gsap.fromTo(this.el, { autoAlpha: 0, scale: 0.55 }, { autoAlpha: 1, scale: 1, duration: d(0.45), ease: 'back.out(1.5)', delay: 0.05 });
    } else {
      this.expanded = false;
      gsap.to(this.el, { autoAlpha: 0, scale: 0.6, duration: d(0.2), ease: 'power2.in', onComplete: () => (this.el.hidden = true) });
      gsap.fromTo(this.title, { autoAlpha: 0, scale: 0.8 }, { autoAlpha: 1, scale: 1, duration: d(0.35), ease: 'power3.out', delay: 0.1 });
    }
  }

  /** Natural size of a state (measured once per change, never per frame). */
  measure(expanded) {
    const el = this.el;
    const prev = { w: el.style.width, h: el.style.height, cls: el.classList.contains('expanded') };
    el.style.width = 'max-content';
    el.style.height = 'auto';
    el.classList.toggle('expanded', expanded);
    const r = { w: el.offsetWidth, h: el.offsetHeight };
    el.classList.toggle('expanded', prev.cls);
    el.style.width = prev.w;
    el.style.height = prev.h;
    return r;
  }

  collapseInstant() {
    this.expanded = false;
    this.el.classList.remove('expanded');
    gsap.set(this.compact, { autoAlpha: 1 });
    gsap.set(this.expandedEl, { autoAlpha: 0 });
    const s = this.measure(false);
    gsap.set(this.el, { width: s.w, height: s.h });
  }

  resize() {
    const s = this.measure(false);
    gsap.to(this.el, { width: s.w, height: s.h, duration: d(0.4), ease: 'power3.out' });
  }

  expand() {
    this.expanded = true;
    const from = { w: this.el.offsetWidth, h: this.el.offsetHeight };
    const to = this.measure(true);
    this.el.classList.add('expanded');
    gsap.fromTo(this.el, { width: from.w, height: from.h }, { width: to.w, height: to.h, duration: d(0.5), ease: 'expo.out' });
    gsap.to(this.compact, { autoAlpha: 0, duration: d(0.12) });
    gsap.fromTo(this.expandedEl, { autoAlpha: 0, scale: 0.92 }, { autoAlpha: 1, scale: 1, duration: d(0.4), ease: 'power3.out', delay: 0.08 });
    clearTimeout(this.autoClose);
    this.autoClose = setTimeout(() => this.collapse(), 5000);
  }

  collapse() {
    if (!this.expanded) return;
    this.expanded = false;
    clearTimeout(this.autoClose);
    const from = { w: this.el.offsetWidth, h: this.el.offsetHeight };
    const to = this.measure(false);
    this.el.classList.remove('expanded');
    gsap.fromTo(this.el, { width: from.w, height: from.h }, { width: to.w, height: to.h, duration: d(0.4), ease: 'expo.out' });
    gsap.to(this.expandedEl, { autoAlpha: 0, duration: d(0.1) });
    gsap.fromTo(this.compact, { autoAlpha: 0 }, { autoAlpha: 1, duration: d(0.3), delay: 0.12 });
  }
}
