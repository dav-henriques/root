// Motion toolkit: GSAP + Flip, reduced-motion awareness, text morphing, rolling digits, springs.
import { gsap } from 'gsap';
import { Flip } from 'gsap/Flip';

gsap.registerPlugin(Flip);
export { gsap, Flip };

export const lowPower = typeof matchMedia !== 'undefined' && matchMedia('(hover: none) and (pointer: coarse)').matches;
if (lowPower) {
  const strip = (v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if ('filter' in v) delete v.filter;
      if (v.startAt) strip(v.startAt);
    }
    return v;
  };
  for (const obj of [gsap, gsap.core.Timeline.prototype]) {
    const { to, from, fromTo } = obj;
    obj.to = function (t, v, ...r) {
      return to.call(this, t, strip(v), ...r);
    };
    obj.from = function (t, v, ...r) {
      return from.call(this, t, strip(v), ...r);
    };
    obj.fromTo = function (t, a, b, ...r) {
      return fromTo.call(this, t, strip(a), strip(b), ...r);
    };
  }
  gsap.ticker.lagSmoothing(250, 33);
}

const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
export let reduced = mq.matches;
mq.addEventListener?.('change', (e) => {
  reduced = e.matches;
  gsap.globalTimeline.timeScale(reduced ? 20 : 1);
});
if (reduced) gsap.globalTimeline.timeScale(20);

/** Duration helper: collapses to ~0 when the user prefers reduced motion. */
export const d = (s) => (reduced ? 0.001 : s);

/**
 * Replace the text of `el` with a per-letter morph: old letters lift away with blur, new letters
 * rise in on a spring. `html` optionally provides custom markup per character group.
 */
export function morphText(el, text, { stagger = 0.022 } = {}) {
  if (el.dataset.text === text) return;
  el.dataset.text = text;
  gsap.killTweensOf(el.querySelectorAll('.mt'));
  const old = [...el.querySelectorAll('.mt')];
  const build = () => {
    el.textContent = '';
    const letters = [...text].map((ch) => {
      const s = document.createElement('span');
      s.className = 'mt';
      s.textContent = ch;
      el.appendChild(s);
      return s;
    });
    if (reduced) return;
    gsap.fromTo(
      letters,
      { yPercent: 55, opacity: 0, filter: 'blur(8px)', scaleY: 1.25 },
      { yPercent: 0, opacity: 1, filter: 'blur(0px)', scaleY: 1, duration: 0.55, ease: 'elastic.out(1, 0.75)', stagger, clearProps: 'filter' },
    );
  };
  if (!old.length || reduced) return build();
  gsap.to(old, {
    yPercent: -45,
    opacity: 0,
    filter: 'blur(6px)',
    duration: 0.16,
    ease: 'power2.in',
    stagger: stagger * 0.5,
    onComplete: build,
  });
}

/** Rolling-digit display (odometer). Non-digits are static. */
export class Odometer {
  constructor(el, { placeholder = '—' } = {}) {
    this.el = el;
    this.placeholder = placeholder;
    this.value = null;
    this.layout = '';
    this.clear();
  }

  clear() {
    this.value = null;
    this.layout = '';
    this.el.classList.add('empty');
    this.el.innerHTML = `<span class="odo-static">${this.placeholder}</span>`;
  }

  set(str) {
    if (str === null || str === undefined) return this.clear();
    if (str === this.value) return;
    const layout = str.replace(/\d/g, '0');
    if (layout !== this.layout) this.build(str, layout);
    this.el.classList.remove('empty');
    const strips = this.el.querySelectorAll('.odo-strip');
    let di = 0;
    for (const ch of str) {
      if (/\d/.test(ch)) {
        const strip = strips[di++];
        const target = -Number(ch) * 10;
        gsap.to(strip, { yPercent: target, duration: d(0.7), ease: 'elastic.out(1, 0.8)', overwrite: true });
      }
    }
    this.value = str;
  }

  build(str, layout) {
    const fresh = this.layout === '';
    this.layout = layout;
    this.el.innerHTML = '';
    const cols = [];
    for (const ch of str) {
      if (/\d/.test(ch)) {
        const col = document.createElement('span');
        col.className = 'odo-col';
        const strip = document.createElement('span');
        strip.className = 'odo-strip';
        for (let i = 0; i < 10; i++) {
          const s = document.createElement('span');
          s.textContent = i;
          strip.appendChild(s);
        }
        col.appendChild(strip);
        this.el.appendChild(col);
        cols.push(col);
      } else {
        const s = document.createElement('span');
        s.className = 'odo-static' + (ch === '.' ? ' dot' : '');
        s.textContent = ch;
        this.el.appendChild(s);
      }
    }
    if (fresh && !reduced) {
      gsap.fromTo(this.el.children, { opacity: 0, yPercent: 40, filter: 'blur(6px)' }, { opacity: 1, yPercent: 0, filter: 'blur(0px)', duration: 0.6, ease: 'expo.out', stagger: 0.04, clearProps: 'filter' });
    }
  }
}

/** Critically-damped-ish spring for continuous values (tuner needle, bars). */
export class Spring {
  constructor(value = 0, { stiffness = 260, damping = 26 } = {}) {
    this.x = value;
    this.v = 0;
    this.target = value;
    this.k = stiffness;
    this.c = damping;
  }
  step(dt) {
    if (reduced) {
      this.x = this.target;
      this.v = 0;
      return this.x;
    }
    // Semi-implicit Euler with substeps for stability.
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.k * (this.target - this.x) - this.c * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  get settled() {
    return Math.abs(this.target - this.x) < 1e-3 && Math.abs(this.v) < 1e-3;
  }
}

/** Press feedback: scale down on pointerdown, spring back on release. */
export function pressable(el, scale = 0.94) {
  const down = () => gsap.to(el, { scale, duration: d(0.12), ease: 'power2.out', overwrite: 'auto' });
  const up = () => gsap.to(el, { scale: 1, duration: d(0.6), ease: 'elastic.out(1.1, 0.45)', overwrite: 'auto' });
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
}
