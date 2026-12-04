// Collapsible modules (persisted), collapsed summaries, and mode-dependent visibility with Flip.
import { gsap, Flip, d, reduced } from './motion.js';
import { $$, haptic } from './util.js';

export class ModuleManager {
  constructor(prefs, onChange) {
    this.prefs = prefs;
    this.onChange = onChange;
    this.modules = new Map();
    this.onScreen = new Set();
    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          for (const e of entries) e.isIntersecting ? this.onScreen.add(e.target.dataset.module) : this.onScreen.delete(e.target.dataset.module);
          // A canvas scrolled into view after the session must be drawn once.
          if (entries.some((e) => e.isIntersecting)) this.onLayout?.();
        })
      : null;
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
      if (io) io.observe(el);
      else this.onScreen.add(id);
      const collapsed = !!prefs.collapsed[id];
      this.applyCollapsed(m, collapsed, false);
      m.head.addEventListener('click', (e) => {
        e.preventDefault();
        haptic('light');
        this.toggle(id);
      });
    }
  }

  /** Worth rendering this frame: visible in the current mode, expanded and in the viewport. */
  isLive(id) {
    const m = this.modules.get(id);
    return !m.el.hidden && !m.el.classList.contains('collapsed') && this.onScreen.has(id);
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
      gsap.to(chevron, { rotation: -90, duration: 0.4, ease: 'power3.out' });
    } else {
      el.classList.remove('collapsed');
      gsap.set(body, { height: 'auto' });
      const h = body.offsetHeight;
      gsap.fromTo(body, { height: 0 }, { height: h, duration: 0.62, ease: 'expo.out', onComplete: () => gsap.set(body, { height: 'auto' }) });
      gsap.fromTo(inner, { opacity: 0, y: -14, scale: 0.985, filter: 'blur(6px)' }, { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', duration: 0.6, delay: 0.06, ease: 'expo.out', clearProps: 'filter,transform' });
      gsap.to(summary, { opacity: 0, y: 4, duration: 0.18, ease: 'power2.in' });
      gsap.to(chevron, { rotation: 0, duration: 0.4, ease: 'power3.out' });
    }
  }

  setSummary(id, text) {
    const m = this.modules.get(id);
    if (m && m.summary.textContent !== text) m.summary.textContent = text;
  }

  /**
   * Mode change choreography (interruptible):
   *   1. modules that leave fade/scale out in place,
   *   2. layout switches; modules that stay glide to their new position (Flip, no absolute
   *      positioning, so nothing overlaps),
   *   3. modules that arrive rise in with a stagger.
   */
  setMode(mode, animate = true) {
    const all = [...this.modules.values()];
    const els = all.map((m) => m.el);
    const foot = document.querySelector('.foot');
    // Interrupt a running switch: snap everything to a clean, consistent state first.
    if (this.modeTl) {
      this.modeTl.kill();
      this.modeTl = null;
      this.flip?.kill();
      gsap.killTweensOf([...els, foot]);
      gsap.set([...els, foot], { clearProps: 'opacity,transform,filter,visibility' });
      if (this.appliedMode) for (const m of all) m.el.hidden = !m.modes.includes(this.appliedMode);
    }
    const target = all.filter((m) => m.modes.includes(mode)).map((m) => m.el);
    const leaving = all.filter((m) => !m.el.hidden && !m.modes.includes(mode)).map((m) => m.el);
    const entering = target.filter((el) => el.hidden);
    const staying = target.filter((el) => !el.hidden);
    this.appliedMode = mode;

    if (!animate || reduced || (!leaving.length && !entering.length)) {
      for (const m of all) m.el.hidden = !m.modes.includes(mode);
      return;
    }

    const tl = gsap.timeline({ onComplete: () => (this.modeTl = null) });
    this.modeTl = tl;
    if (leaving.length) {
      tl.to(leaving, { opacity: 0, scale: 0.965, y: -6, filter: 'blur(6px)', duration: 0.2, ease: 'power2.in', stagger: 0.025 });
    }
    tl.add(() => {
      const state = Flip.getState([...staying, foot]);
      for (const el of leaving) {
        el.hidden = true;
        gsap.set(el, { clearProps: 'opacity,transform,filter' });
      }
      for (const el of entering) el.hidden = false;
      gsap.set(entering, { opacity: 0 });
      this.flip = Flip.from(state, { duration: 0.6, ease: 'expo.out', simple: true });
      tl.add(
        gsap.fromTo(
          entering,
          { opacity: 0, y: 26, scale: 0.97, filter: 'blur(8px)' },
          { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', duration: 0.6, ease: 'expo.out', stagger: 0.06, clearProps: 'opacity,transform,filter' },
        ),
      );
      this.onLayout?.();
    });
  }
}
