// Collapsible modules (persisted), collapsed summaries, and mode-dependent visibility with Flip.
import { gsap, Flip, d, reduced } from './motion.js';
import { $$, haptic } from './util.js';

export class ModuleManager {
  constructor(prefs, onChange) {
    this.prefs = prefs;
    this.onChange = onChange;
    this.modules = new Map();
    for (const el of $$('.module')) {
      const id = el.dataset.module;
      const m = {
        el,
        head: el.querySelector('.m-head'),
        body: el.querySelector('.m-body'),
        inner: el.querySelector('.m-inner'),
        toggle: el.querySelector('.m-toggle'),
        summary: el.querySelector('[data-summary]'),
        modes: el.dataset.modes.split(' '),
      };
      this.modules.set(id, m);
      const collapsed = !!prefs.collapsed[id];
      this.applyCollapsed(m, collapsed, false);
      m.head.addEventListener('click', (e) => {
        e.preventDefault();
        haptic('light');
        this.toggle(id);
      });
    }
  }

  isCollapsed(id) {
    return this.modules.get(id).el.classList.contains('collapsed');
  }

  toggle(id) {
    const m = this.modules.get(id);
    const collapsed = !m.el.classList.contains('collapsed');
    this.applyCollapsed(m, collapsed, true);
    this.prefs.collapsed[id] = collapsed;
    this.onChange?.();
  }

  applyCollapsed(m, collapsed, animate) {
    const { el, body, inner, toggle, summary } = m;
    toggle.setAttribute('aria-label', collapsed ? 'Expand' : 'Collapse');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const chevron = toggle.querySelector('svg') || toggle;
    gsap.killTweensOf([body, inner, summary, chevron]);
    if (!animate || reduced) {
      el.classList.toggle('collapsed', collapsed);
      gsap.set(body, { height: collapsed ? 0 : 'auto' });
      gsap.set(summary, { opacity: collapsed ? 1 : 0, y: collapsed ? 0 : 4 });
      gsap.set(chevron, { rotation: collapsed ? -90 : 0 });
      return;
    }
    if (collapsed) {
      const h = body.offsetHeight;
      el.classList.add('collapsed');
      gsap.fromTo(body, { height: h }, { height: 0, duration: 0.5, ease: 'expo.inOut' });
      gsap.to(inner, { opacity: 0, y: -10, scale: 0.985, filter: 'blur(4px)', duration: 0.28, ease: 'power2.in' });
      gsap.to(summary, { opacity: 1, y: 0, duration: 0.5, delay: 0.18, ease: 'expo.out' });
      gsap.to(chevron, { rotation: -90, duration: 0.6, ease: 'elastic.out(1, 0.55)' });
    } else {
      el.classList.remove('collapsed');
      gsap.set(body, { height: 'auto' });
      const h = body.offsetHeight;
      gsap.fromTo(body, { height: 0 }, { height: h, duration: 0.62, ease: 'expo.out', onComplete: () => gsap.set(body, { height: 'auto' }) });
      gsap.fromTo(inner, { opacity: 0, y: -14, scale: 0.985, filter: 'blur(6px)' }, { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', duration: 0.6, delay: 0.06, ease: 'expo.out', clearProps: 'filter,transform' });
      gsap.to(summary, { opacity: 0, y: 4, duration: 0.18, ease: 'power2.in' });
      gsap.to(chevron, { rotation: 0, duration: 0.7, ease: 'elastic.out(1, 0.5)' });
    }
  }

  setSummary(id, text) {
    const m = this.modules.get(id);
    if (m && m.summary.textContent !== text) m.summary.textContent = text;
  }

  /** Show only modules relevant to the mode; others leave with a Flip transition. */
  setMode(mode, animate = true) {
    const els = [...this.modules.values()].map((m) => m.el);
    const state = animate && !reduced ? Flip.getState([...els, document.querySelector('.foot')]) : null;
    for (const m of this.modules.values()) m.el.hidden = !m.modes.includes(mode);
    if (!state) return;
    Flip.from(state, {
      duration: 0.6,
      ease: 'expo.out',
      absolute: true,
      nested: true,
      onEnter: (entering) =>
        gsap.fromTo(entering, { opacity: 0, y: 24, scale: 0.98, filter: 'blur(8px)' }, { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', duration: 0.6, ease: 'expo.out', stagger: 0.05, clearProps: 'filter,transform' }),
      onLeave: (leaving) => gsap.to(leaving, { opacity: 0, scale: 0.97, filter: 'blur(6px)', duration: d(0.3), ease: 'power2.in' }),
    });
  }
}
