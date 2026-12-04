// The listen button: gesture wiring (Pointer Events + capture), state choreography, and a live
// organic waveform ring drawn from the analyser's time-domain data.
import { gsap, d, reduced } from './motion.js';
import { PressController } from './press.js';
import { haptic, fitCanvas } from './util.js';

export class ListenButton {
  constructor({ el, wave, hint, time, onStart, onStop }) {
    this.el = el;
    this.core = el.querySelector('.listen-core');
    this.ring = el.querySelector('.listen-ring');
    this.arc = el.querySelector('.listen-arc circle');
    this.wave = wave;
    this.hint = hint;
    this.time = time;
    this.state = 'idle';
    this.analyser = null;
    this.td = null;
    this.smooth = new Float32Array(96);
    this.level = 0;
    this.press = new PressController({
      holdMs: 320,
      onStart: () => {
        haptic('medium');
        onStart();
      },
      onStop: () => {
        haptic('light');
        onStop();
      },
    });
    this.bind();
  }

  bind() {
    const el = this.el;
    let pointerId = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || pointerId !== null) return;
      e.preventDefault();
      pointerId = e.pointerId;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {}
      gsap.to(this.ring, { scale: 0.92, duration: d(0.12), ease: 'power2.out', overwrite: 'auto' });
      this.press.down();
      this.holdCheck = setTimeout(() => this.updateHoldVisual(), this.press.holdMs + 10);
    });
    const release = (cancel) => (e) => {
      if (e.pointerId !== pointerId) return;
      pointerId = null;
      clearTimeout(this.holdCheck);
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {}
      gsap.to(this.ring, { scale: 1, duration: d(0.7), ease: 'elastic.out(1.2, 0.4)', overwrite: 'auto' });
      cancel ? this.press.cancel() : this.press.up();
      this.updateHoldVisual();
    };
    el.addEventListener('pointerup', release(false));
    el.addEventListener('pointercancel', release(true));
    el.addEventListener('lostpointercapture', (e) => {
      if (pointerId !== null) release(true)(e);
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) this.press.toggle();
      }
    });
    // Suppress the synthetic click (keyboard handled above).
    el.addEventListener('click', (e) => e.preventDefault());
  }

  updateHoldVisual() {
    const holding = this.press.holding && this.state !== 'idle';
    this.el.classList.toggle('holding', holding);
  }

  /** Session ended outside the button (error, interruption). */
  reset() {
    this.press.reset();
    this.updateHoldVisual();
  }

  setAnalyser(a) {
    this.analyser = a;
    this.td = a ? new Float32Array(a.fftSize) : null;
  }

  setState(state) {
    if (state === this.state) return;
    const prev = this.state;
    this.state = state;
    this.el.dataset.state = state;
    this.el.setAttribute('aria-pressed', String(state === 'listening'));
    this.el.setAttribute('aria-label', state === 'listening' ? 'Stop listening' : 'Listen');
    const core = this.core;
    gsap.killTweensOf([core, this.arc]);
    if (state === 'requesting' || state === 'starting') {
      // Breathing while the system prepares the microphone.
      gsap.to(core, { scale: 0.82, borderRadius: '50%', duration: d(0.4), ease: 'power3.out' });
      gsap.to(core, { scale: 0.74, duration: 0.7, ease: 'sine.inOut', yoyo: true, repeat: -1, delay: 0.4 });
      gsap.fromTo(this.arc, { strokeDashoffset: 289 }, { strokeDashoffset: 200, duration: 0.9, ease: 'power2.inOut', yoyo: true, repeat: -1 });
      gsap.to(this.arc, { rotation: 360, svgOrigin: '50 50', duration: 1.2, ease: 'none', repeat: -1 });
    } else if (state === 'listening') {
      // Morph: circle → rounded square "stop" glyph, with an overshooting spring.
      gsap.to(core, { scale: 0.5, borderRadius: '22%', rotation: 0, duration: d(0.75), ease: 'elastic.out(1, 0.55)' });
      gsap.to(this.arc, { strokeDashoffset: 289, duration: d(0.3), ease: 'power2.out' });
      this.morphStatus(true);
      this.t0 = performance.now();
    } else if (state === 'analyzing') {
      // Square collapses to a dot while the session is consolidated.
      gsap.to(core, { scale: 0.3, borderRadius: '50%', duration: d(0.45), ease: 'back.in(1.4)' });
      gsap.fromTo(this.arc, { strokeDashoffset: 289, rotation: 0 }, { strokeDashoffset: 0, duration: d(0.6), ease: 'expo.inOut', svgOrigin: '50 50' });
    } else {
      // Back home: elastic re-inflation, arc fades, hint returns.
      gsap.to(core, { scale: 1, borderRadius: '50%', rotation: 0, duration: d(prev === 'analyzing' ? 0.9 : 0.6), ease: 'elastic.out(1.05, 0.42)' });
      gsap.to(this.arc, { strokeDashoffset: -289, duration: d(0.6), ease: 'expo.out', onComplete: () => gsap.set(this.arc, { strokeDashoffset: 289, rotation: 0, svgOrigin: '50 50' }) });
      this.morphStatus(false);
      if (state === 'error') gsap.fromTo(this.el, { x: -7 }, { x: 0, duration: d(0.6), ease: 'elastic.out(1.2, 0.25)' });
    }
    this.updateHoldVisual();
  }

  /** The status capsule above the island morphs between hint and live timer. */
  morphStatus(live) {
    const el = this.hint;
    if (el.classList.contains('live') === live) return;
    if (live) this.time.textContent = '00:00';
    const w0 = el.offsetWidth;
    el.classList.toggle('live', live);
    const w1 = el.offsetWidth;
    gsap.fromTo(el, { width: w0 }, { width: w1, duration: d(0.6), ease: 'elastic.out(1, 0.7)', clearProps: 'width' });
    gsap.fromTo(el.children, { opacity: 0, filter: 'blur(6px)', scale: 0.9 }, { opacity: 1, filter: 'blur(0px)', scale: 1, duration: d(0.45), ease: 'expo.out', clearProps: 'filter' });
  }

  /** Called every animation frame. */
  render(now, dt) {
    const listening = this.state === 'listening';
    if (listening && this.t0) {
      const s = Math.floor((now - this.t0) / 1000);
      const txt = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      if (this.time.textContent !== txt) this.time.textContent = txt;
    }
    // Waveform ring
    const { w, h, dpr } = fitCanvas(this.wave);
    const ctx = this.wave.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    let target = 0;
    const N = this.smooth.length;
    if (listening && this.analyser && this.td) {
      this.analyser.getFloatTimeDomainData(this.td);
      const td = this.td;
      const step = Math.floor(td.length / N);
      let sum = 0;
      for (let i = 0; i < N; i++) {
        let m = 0;
        for (let j = 0; j < step; j += 4) m = Math.max(m, Math.abs(td[i * step + j]));
        // Asymmetric smoothing per point: organic motion, quick rise, slow fall.
        const cur = this.smooth[i];
        this.smooth[i] = m > cur ? cur + (m - cur) * 0.45 : cur + (m - cur) * 0.12;
        sum += td[i * step] * td[i * step];
      }
      target = Math.min(1, Math.sqrt(sum / N) * 6);
    } else {
      for (let i = 0; i < N; i++) this.smooth[i] *= 0.88;
    }
    this.level += (target - this.level) * Math.min(1, dt * 10);
    const energy = this.smooth.reduce((a, b) => a + b, 0);
    if (energy < 0.002 && this.level < 0.002) return;

    const cx = w / 2;
    const cy = h / 2;
    const R = 42 * dpr;
    const amp = 20 * dpr;
    // Neighbour-averaged radii → smooth closed blob.
    const radii = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = this.smooth[(i - 1 + N) % N], b = this.smooth[i], c = this.smooth[(i + 1) % N];
      radii[i] = R + amp * Math.min(1, Math.sqrt((a + 2 * b + c) / 4) * 1.4);
    }
    const t = now / 1000;
    const draw = (scale, alpha, width, rot) => {
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const k = i % N;
        const ang = (k / N) * Math.PI * 2 + rot;
        const r = R + (radii[k] - R) * scale;
        const x = cx + Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(x, y);
        else {
          const pk = (k - 1 + N) % N;
          const pa = (pk / N) * Math.PI * 2 + rot;
          const pr = R + (radii[pk] - R) * scale;
          const px = cx + Math.cos(pa) * pr;
          const py = cy + Math.sin(pa) * pr;
          ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
        }
      }
      ctx.closePath();
      ctx.strokeStyle = `rgba(255, 45, 58, ${alpha})`;
      ctx.lineWidth = width * dpr;
      ctx.stroke();
    };
    // Soft glow disc scaled by level
    const g = ctx.createRadialGradient(cx, cy, R * 0.8, cx, cy, R + amp * 1.3);
    g.addColorStop(0, `rgba(255, 45, 58, ${0.2 * this.level})`);
    g.addColorStop(1, 'rgba(255, 45, 58, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R + amp * 1.3, 0, Math.PI * 2);
    ctx.fill();
    if (!reduced) {
      draw(0.55, 0.22, 1, t * 0.35);
      draw(0.85, 0.35, 1.2, -t * 0.2);
    }
    draw(1, 0.85, 1.6, 0);
  }
}
