// Result views: signal strip, key + pitch classes, chord + timeline, tuner, tempo.
// Views receive snapshots (~20 Hz) and animate toward them on the shared animation frame.
import { gsap, d, morphText, Odometer, Spring, reduced } from './motion.js';
import { $, icon, fitCanvas, fmt, sizeOf } from './util.js';
import { PITCH_CLASSES } from '../dsp/notes.js';
import { scaleNotes } from '../theory/music.js';

const MODE_LABEL = { major: 'Major', minor: 'Minor' };

function setConf(el, value, low = 0.45) {
  if (!el._bar) {
    el.innerHTML = '<span class="ct"><b></b></span><span class="cv">—</span>';
    el._bar = el.querySelector('b');
    el._val = el.querySelector('.cv');
  }
  const v = value == null ? 0 : Math.max(0, Math.min(1, value));
  el._bar.style.transform = `scaleX(${v.toFixed(3)})`;
  el._val.textContent = value == null ? '—' : `${Math.round(v * 100)}%`;
  el.classList.toggle('low', value != null && value < low);
  el.setAttribute('aria-label', value == null ? 'No confidence' : `Confidence ${Math.round(v * 100)}%`);
}

function setStatus(el, text, live = false) {
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('live', live);
}

// ── Signal strip ──────────────────────────────────────────────────────────
export class SignalView {
  constructor() {
    this.meter = $('#signalMeter');
    this.fill = this.meter.querySelector('.sm-fill');
    this.peak = this.meter.querySelector('.sm-peak');
    this.cover = this.meter.querySelector('.sm-cover');
    this.state = $('#signalState');
    this.title = $('#micTitle');
    this.info = $('#signalInfo');
    this.db = $('#micDb');
    this.idleState = 'Idle';
  }
  update(sig, listening) {
    if (!listening || !sig) {
      this.cover.style.transform = 'scaleX(1)';
      this.peak.style.opacity = '0';
      this.setQuality(this.idleState, '');
      this.db.textContent = '−∞ dB';
      return;
    }
    // −66 dBFS … 0 dBFS
    const lvl = Math.max(0, Math.min(1, (sig.rmsDb + 66) / 66));
    const pk = Math.max(0, Math.min(1, (sig.peakDb + 66) / 66));
    this.cover.style.transform = `scaleX(${(1 - lvl).toFixed(3)})`;
    this.peak.style.opacity = '1';
    this.peak.style.transform = `translateX(${(pk * sizeOf(this.meter).width - 2).toFixed(1)}px)`;
    this.db.textContent = sig.rmsDb < -90 ? '−∞ dB' : `${sig.rmsDb < 0 ? '−' : ''}${Math.abs(sig.rmsDb).toFixed(0)} dB`;
    const map = { silent: ['Quiet', 'warn'], low: ['Low', 'warn'], good: ['Good', 'good'], hot: ['Hot', 'warn'], clip: ['Clipping', 'bad'], noisy: ['Noisy', 'warn'] };
    const [t, c] = map[sig.quality] || ['—', ''];
    this.setQuality(t, c);
  }
  setQuality(text, cls) {
    if (this.state.textContent !== text) {
      this.state.textContent = text;
      gsap.fromTo(this.state, { scale: 0.85 }, { scale: 1, duration: d(0.45), ease: 'back.out(2.5)' });
    }
    this.state.className = 'q-pill ' + cls;
  }
  /** Title + subtitle of the microphone card, with a soft text morph. */
  setStatus(title, sub, idleState) {
    if (idleState) this.idleState = idleState;
    for (const [el, txt] of [[this.title, title], [this.info, sub]]) {
      if (el.textContent === txt) continue;
      gsap.killTweensOf(el);
      gsap.to(el, {
        opacity: 0, y: -5, duration: d(0.12), ease: 'power2.in',
        onComplete: () => {
          el.textContent = txt;
          gsap.fromTo(el, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: d(0.35), ease: 'expo.out' });
        },
      });
    }
  }
  setInfo(text) {
    this.info.textContent = text;
  }
}

// ── Key & pitch classes ──────────────────────────────────────────────────
export class KeyView {
  constructor() {
    this.name = $('#keyName');
    this.status = $('#keyStatus');
    this.conf = $('#keyConf');
    this.root = $('#keyRoot');
    this.mode = $('#keyMode');
    this.evidence = $('#keyEvidence');
    this.scale = $('#scaleNotes');
    this.pcsEl = $('#pcs');
    this.bars = PITCH_CLASSES.map((n) => {
      const pc = document.createElement('div');
      pc.className = 'pc';
      pc.innerHTML = `<div class="pc-bar"><div class="pc-fill"></div></div><span class="pc-name">${n}</span><span class="pc-dot"></span>`;
      this.pcsEl.appendChild(pc);
      return { el: pc, fill: pc.querySelector('.pc-fill'), spring: new Spring(0, { stiffness: 180, damping: 22 }) };
    });
    this.current = null;
    this.clear();
  }

  clear() {
    this.current = null;
    this.name.dataset.text = '';
    this.name.innerHTML = '<span class="ph">No key yet</span>';
    this.root.textContent = '—';
    this.mode.textContent = '—';
    this.evidence.textContent = '0.0 s';
    setConf(this.conf, null);
    setStatus(this.status, 'Press listen and play a sample');
    this.renderScale(null);
    this.bars.forEach((b) => {
      b.spring.target = 0;
      b.el.classList.remove('in-scale', 'tonic');
    });
  }

  renderScale(key) {
    const sig = key ? `${key.tonic}-${key.mode}` : '';
    if (this.scale.dataset.sig === sig) return;
    this.scale.dataset.sig = sig;
    this.scale.innerHTML = '';
    if (!key) {
      this.scale.innerHTML = '<span class="empty">Shown once a key is found</span>';
      this.bars.forEach((b) => b.el.classList.remove('in-scale', 'tonic'));
      return;
    }
    const notes = scaleNotes(key.tonic, key.mode);
    const chips = notes.map((n, i) => {
      const c = document.createElement('span');
      c.className = 'note' + (i === 0 ? ' tonic' : '');
      c.textContent = n;
      this.scale.appendChild(c);
      return c;
    });
    gsap.fromTo(chips, { opacity: 0, y: 10, scale: 0.85 }, { opacity: 1, y: 0, scale: 1, duration: d(0.6), ease: 'elastic.out(1, 0.6)', stagger: 0.035 });
    this.bars.forEach((b, pc) => {
      b.el.classList.toggle('in-scale', notes.includes(PITCH_CLASSES[pc]));
      b.el.classList.toggle('tonic', PITCH_CLASSES[pc] === key.tonic);
    });
  }

  update(snap, listening) {
    const k = snap.key || {};
    this.evidence.textContent = `${fmt(k.evidenceSec || 0, 1)} s`;
    if (k.status === 'ok') {
      const tonic = PITCH_CLASSES[k.tonicPc];
      const key = { tonic, mode: k.mode };
      this.current = key;
      morphText(this.name, `${tonic} ${MODE_LABEL[k.mode]}`);
      this.root.textContent = tonic;
      this.mode.textContent = k.mode === 'minor' ? 'Minor' : 'Major';
      setConf(this.conf, k.confidence);
      this.renderScale(key);
      const low = k.confidence < 0.45;
      setStatus(this.status, snap.final ? (low ? 'Estimated — low confidence' : 'Consolidated over the session') : low ? 'Estimated — keep the loop playing' : 'Accumulating evidence', listening);
    } else if (!this.current) {
      const msg = {
        listening: listening ? 'Listening…' : 'Press listen and play a sample',
        pending: 'Accumulating evidence…',
        uncertain: 'Key unclear — not enough tonal evidence',
        insufficient: 'Not enough audio',
      }[k.status] || 'Listening…';
      setStatus(this.status, msg, listening);
    }
    // Pitch-class presence (relative to the strongest class; not a transcription).
    const c = snap.chroma || [];
    let max = 0;
    for (const v of c) max = Math.max(max, v);
    this.bars.forEach((b, i) => (b.spring.target = max > 0.02 ? Math.pow(c[i] / max, 1.3) : 0));
  }

  render(dt) {
    for (const b of this.bars) {
      if (b.spring.settled && b.drawn === b.spring.x) continue;
      const v = b.spring.step(dt);
      b.drawn = v;
      b.fill.style.transform = `scaleY(${Math.max(0, Math.min(1.04, v)).toFixed(4)})`;
    }
  }

  summary() {
    return this.current ? `${this.current.tonic} ${this.current.mode === 'minor' ? 'Minor' : 'Major'}` : '—';
  }
}

// ── Chords ───────────────────────────────────────────────────────────────
export class ChordView {
  constructor({ onClear }) {
    this.name = $('#chordName');
    this.notes = $('#chordNotes');
    this.status = $('#chordStatus');
    this.conf = $('#chordConf');
    this.badge = $('#chordBadge');
    this.scroller = $('#timeline');
    this.track = $('#timelineTrack');
    this.items = [];
    this.label = null;
    $('#clearTimeline').addEventListener('click', () => onClear());
    this.clear();
  }

  clear() {
    this.label = null;
    this.items = [];
    this.track.innerHTML = '<span class="timeline-empty">Chords will appear here as they change</span>';
    this.name.innerHTML = '<span class="ph">No chord yet</span>';
    this.notes.innerHTML = '';
    this.notes.dataset.sig = '';
    this.badge.hidden = true;
    setConf(this.conf, null);
    setStatus(this.status, 'Waiting for harmony');
  }

  clearTimeline() {
    const chips = [...this.track.children];
    if (!chips.length || !this.items.length) return;
    gsap.to(chips, {
      opacity: 0, x: -20, scale: 0.9, filter: 'blur(4px)', duration: d(0.28), stagger: 0.025, ease: 'power2.in',
      onComplete: () => {
        this.items = [];
        this.track.innerHTML = '<span class="timeline-empty">Chords will appear here as they change</span>';
      },
    });
  }

  setChord(label, root, quality) {
    if (this.label === label) return;
    this.label = label;
    const rootName = label.startsWith(root) ? root : label.slice(0, label.length - quality.length);
    const q = label.slice(rootName.length);
    const old = [...this.name.children];
    const build = () => {
      this.name.innerHTML = `<span class="cr">${rootName}</span><span class="cq">${q}</span>`;
      if (!reduced) {
        gsap.fromTo(this.name.querySelector('.cr'), { yPercent: 50, opacity: 0, filter: 'blur(10px)', scale: 1.08 }, { yPercent: 0, opacity: 1, filter: 'blur(0px)', scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.7)', clearProps: 'filter' });
        gsap.fromTo(this.name.querySelector('.cq'), { x: -12, opacity: 0, filter: 'blur(6px)' }, { x: 0, opacity: 1, filter: 'blur(0px)', duration: 0.5, delay: 0.06, ease: 'expo.out', clearProps: 'filter' });
      }
    };
    if (old.length && !reduced) gsap.to(old, { yPercent: -40, opacity: 0, filter: 'blur(8px)', duration: 0.14, ease: 'power2.in', onComplete: build });
    else build();
  }

  update(snap, listening) {
    const c = snap.chord || {};
    if (c.status === 'ok') {
      const qSuffix = c.label.slice(PITCH_CLASSES[c.root].length);
      this.setChord(c.label, PITCH_CLASSES[c.root], qSuffix);
      const sig = c.notes.join(',');
      if (this.notes.dataset.sig !== sig) {
        this.notes.dataset.sig = sig;
        this.notes.innerHTML = '';
        const chips = c.notes.map((n) => {
          const sp = document.createElement('span');
          sp.textContent = n;
          return this.notes.appendChild(sp);
        });
        gsap.fromTo(chips, { opacity: 0, y: 6, scale: 0.9 }, { opacity: 1, y: 0, scale: 1, duration: d(0.45), ease: 'back.out(2)', stagger: 0.03 });
      }
      setConf(this.conf, c.confidence);
      this.badge.hidden = !c.estimated;
      setStatus(this.status, c.holding ? 'Uncertain chord — holding last' : c.estimated ? 'Estimated — ambiguous harmony' : 'Detected', listening);
    } else if (c.status === 'done') {
      setStatus(this.status, 'Session progression below');
      this.badge.hidden = true;
    } else if (listening) {
      setStatus(this.status, c.status === 'uncertain' ? 'Uncertain chord' : 'Listening…', true);
    }
    this.renderTimeline(snap.timeline || [], listening && c.status === 'ok' ? c.label : null);
  }

  renderTimeline(tl, currentLabel) {
    if (!tl.length) {
      if (this.items.length) {
        this.items = [];
        this.track.innerHTML = '<span class="timeline-empty">Chords will appear here as they change</span>';
      }
      return;
    }
    if (!this.items.length) this.track.innerHTML = '';
    // Update existing durations, append new chips.
    let added = false;
    tl.forEach((c, i) => {
      let item = this.items[i];
      if (!item || item.label !== c.label) {
        // Timeline was consolidated (finalize) → rebuild from here.
        while (this.items.length > i) this.items.pop().nodes.forEach((n) => n.remove());
        const nodes = [];
        if (i > 0) {
          const ar = document.createElement('span');
          ar.className = 'tl-arrow';
          ar.appendChild(icon('ArrowRight'));
          this.track.appendChild(ar);
          nodes.push(ar);
        }
        const chip = document.createElement('div');
        chip.className = 'tl-chip';
        chip.innerHTML = `<b></b><small></small>`;
        chip.querySelector('b').textContent = c.label;
        this.track.appendChild(chip);
        nodes.push(chip);
        item = { label: c.label, chip, nodes };
        this.items.push(item);
        gsap.fromTo(nodes, { opacity: 0, scale: 0.6, x: -14, filter: 'blur(6px)' }, { opacity: 1, scale: 1, x: 0, filter: 'blur(0px)', duration: d(0.7), ease: 'elastic.out(1, 0.6)', clearProps: 'filter' });
        added = true;
      }
      item.chip.classList.toggle('est', !!c.estimated);
      item.chip.querySelector('small').textContent = `${fmt(c.dur, 1)} s`;
      // Width encodes duration (bounded).
      item.chip.style.minWidth = `${Math.round(62 + Math.min(60, c.dur * 10))}px`;
    });
    while (this.items.length > tl.length) this.items.pop().nodes.forEach((n) => n.remove());
    const lastIdx = this.items.length - 1;
    this.items.forEach((it, i) => it.chip.classList.toggle('current', i === lastIdx && it.label === currentLabel));
    if (added) requestAnimationFrame(() => this.scroller.scrollTo({ left: this.scroller.scrollWidth, behavior: reduced ? 'auto' : 'smooth' }));
  }

  summary(tl) {
    if (!tl || !tl.length) return this.label || '—';
    return tl.slice(-4).map((c) => c.label).join(' — ');
  }
}

// ── Tuner ────────────────────────────────────────────────────────────────
export class TunerView {
  constructor() {
    this.noteEl = $('#tunerNote');
    this.nameEl = this.noteEl.querySelector('.tn-name');
    this.accEl = this.noteEl.querySelector('.tn-acc');
    this.octEl = this.noteEl.querySelector('.tn-oct');
    this.hz = $('#tunerHz');
    this.cents = $('#tunerCents');
    this.needle = $('#tsNeedle');
    this.scaleEl = $('#tunerScale');
    this.status = $('#tunerStatus');
    this.states = { flat: $('[data-ts="flat"]'), tune: $('[data-ts="tune"]'), sharp: $('[data-ts="sharp"]') };
    this.spring = new Spring(0, { stiffness: 320, damping: 24 });
    this.active = false;
    this.note = null;
    const ticks = $('#tsTicks');
    for (let c = -50; c <= 50; c += 5) {
      const t = document.createElement('i');
      t.style.left = `${(c + 50)}%`;
      if (c % 25 === 0) t.className = 'major';
      if (c === 0) t.className = 'zero';
      ticks.appendChild(t);
      if (c % 25 === 0 && c !== 0) {
        const l = document.createElement('span');
        l.style.left = `${c + 50}%`;
        l.textContent = (c > 0 ? '+' : '') + c;
        ticks.appendChild(l);
      }
    }
    this.clear();
  }

  clear() {
    this.note = null;
    this.setNote(null);
    this.hz.textContent = '—';
    this.cents.textContent = '—';
    this.active = false;
    this.spring.target = 0;
    this.needle.classList.remove('active', 'intune');
    Object.values(this.states).forEach((s) => s.classList.remove('on'));
    setStatus(this.status, 'A4 = 440 Hz');
  }

  setNote(t) {
    const key = t ? `${t.note}${t.octave}` : '';
    if (this.noteEl.dataset.key === key) return;
    this.noteEl.dataset.key = key;
    const apply = () => {
      this.noteEl.classList.toggle('empty', !t);
      if (!t) {
        this.nameEl.textContent = 'No pitch yet';
        this.nameEl.classList.add('dim');
        this.accEl.textContent = '';
        this.octEl.textContent = '';
      } else {
        this.nameEl.classList.remove('dim');
        this.nameEl.textContent = t.note[0];
        this.accEl.textContent = t.note.length > 1 ? '♯' : '';
        this.octEl.textContent = String(t.octave);
      }
      if (!reduced && t) gsap.fromTo([this.nameEl, this.accEl, this.octEl], { yPercent: 30, opacity: 0, filter: 'blur(8px)', scale: 0.92 }, { yPercent: 0, opacity: 1, filter: 'blur(0px)', scale: 1, duration: 0.42, ease: 'back.out(2)', stagger: 0.03, clearProps: 'filter' });
    };
    if (reduced) return apply();
    gsap.to([this.nameEl, this.accEl, this.octEl], { yPercent: -25, opacity: 0, filter: 'blur(6px)', duration: 0.09, ease: 'power1.in', onComplete: apply });
  }

  update(snap, listening) {
    const t = snap.tuner || {};
    if (t.status === 'ok') {
      this.note = `${t.note}${t.octave}`;
      this.setNote(t);
      this.hz.textContent = t.freq.toFixed(1);
      const c = Math.round(t.cents);
      this.cents.textContent = (c > 0 ? '+' : c < 0 ? '−' : '±') + Math.abs(c);
      this.spring.target = Math.max(-50, Math.min(50, t.cents));
      this.active = true;
      const zone = Math.abs(t.cents) <= 5 ? 'tune' : t.cents < 0 ? 'flat' : 'sharp';
      Object.entries(this.states).forEach(([k, el]) => el.classList.toggle('on', k === zone));
      this.needle.classList.add('active');
      this.needle.classList.toggle('intune', zone === 'tune');
      setStatus(this.status, t.missingFundamental ? 'Weak fundamental — estimated from harmonics' : t.holding ? 'Holding last reading' : 'A4 = 440 Hz', listening);
    } else {
      if (listening) setStatus(this.status, t.status === 'unstable' ? 'No stable pitch' : 'Listening…', true);
      if (!listening && this.note) return; // keep last reading after the session
      this.active = false;
      this.needle.classList.remove('active', 'intune');
      Object.values(this.states).forEach((s) => s.classList.remove('on'));
      if (listening && t.status !== 'ok') {
        this.setNote(null);
        this.hz.textContent = '—';
        this.cents.textContent = '—';
        this.note = null;
        this.spring.target = 0;
      }
    }
  }

  render(dt) {
    if (this.spring.settled && this._lastX === this.spring.x) return;
    const x = this.spring.step(dt);
    this._lastX = x;
    const w = sizeOf(this.scaleEl).width - 36;
    this.needle.style.transform = `translateX(${((x / 100) * w).toFixed(2)}px)`;
  }

  summary() {
    return this.note || '—';
  }
}

// ── Tempo ────────────────────────────────────────────────────────────────
export class TempoView {
  constructor({ onAlt }) {
    this.odo = new Odometer($('#bpmOdo'));
    this.status = $('#tempoStatus');
    this.conf = $('#tempoConf');
    this.reg = $('#regularity');
    this.count = $('#onsetCount');
    this.evidence = $('#tempoEvidence');
    this.canvas = $('#onsetCanvas');
    this.alts = { 0.5: $('#altHalf'), 1: $('#altOne'), 2: $('#altDouble') };
    this.factor = 1;
    this.bpm = null;
    this.onsets = [];
    this.snapAt = 0;
    Object.entries(this.alts).forEach(([f, el]) =>
      el.addEventListener('click', () => {
        this.factor = Number(f);
        this.refreshAlts();
        this.renderBpm();
        onAlt?.();
      }),
    );
    this.clear();
  }

  clear() {
    this.bpm = null;
    this.factor = 1;
    this.odo.clear();
    setConf(this.conf, null);
    this.reg.textContent = '—';
    this.count.textContent = '—';
    this.evidence.textContent = '0.0 s';
    this.onsets = [];
    setStatus(this.status, 'Detecting tempo needs ~5 s of audio');
    this.refreshAlts();
  }

  get displayBpm() {
    return this.bpm ? this.bpm * this.factor : null;
  }

  refreshAlts() {
    Object.entries(this.alts).forEach(([f, el]) => {
      el.disabled = !this.bpm;
      el.classList.toggle('active', Number(f) === this.factor);
      el.querySelector('.num').textContent = this.bpm ? (this.bpm * Number(f)).toFixed(1) : '—';
    });
  }

  renderBpm() {
    const v = this.displayBpm;
    this.odo.set(v ? v.toFixed(1) : null);
  }

  update(snap, listening) {
    const t = snap.tempo || {};
    this.evidence.textContent = `${fmt(t.evidenceSec || 0, 1)} s`;
    this.onsets = snap.onsets || this.onsets;
    this.snapAt = performance.now();
    this.count.textContent = String((snap.onsets || []).length);
    if (t.status === 'ok') {
      const changed = !this.bpm || Math.abs(this.bpm - t.bpm) > 0.04;
      this.bpm = t.bpm;
      if (changed) {
        this.renderBpm();
        this.refreshAlts();
      }
      setConf(this.conf, t.confidence);
      this.reg.textContent = t.regularity == null ? '—' : `${Math.round(t.regularity * 100)}%`;
      setStatus(this.status, snap.final ? 'Consolidated over the session' : t.confidence < 0.45 ? 'Estimated — keep it playing' : 'Locked', listening);
    } else if (!this.bpm) {
      setStatus(this.status, t.status === 'insufficient' ? 'Not enough audio' : listening ? 'Detecting tempo…' : 'Detecting tempo needs ~5 s of audio', listening);
    }
  }

  render(listening) {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const ctx = this.canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const span = 6;
    const age = listening ? (performance.now() - this.snapAt) / 1000 : 0;
    // Beat grid anchored to the most recent strong onset.
    const bpm = this.displayBpm;
    if (bpm && this.onsets.length) {
      const strong = this.onsets.reduce((a, b) => (b.s > a.s * 0.9 && b.dt < a.dt ? b : a), this.onsets[0]);
      const T = 60 / bpm;
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      ctx.lineWidth = 1 * dpr;
      for (let k = -2; k < span / T + 2; k++) {
        const dt = strong.dt + age + k * T;
        const x = w - (dt / span) * w;
        if (x < 0 || x > w) continue;
        ctx.beginPath();
        ctx.moveTo(x, 6 * dpr);
        ctx.lineTo(x, h - 6 * dpr);
        ctx.stroke();
      }
    }
    // Baseline
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, h - 10 * dpr, w, 1 * dpr);
    let maxS = 0;
    for (const o of this.onsets) maxS = Math.max(maxS, o.s);
    for (const o of this.onsets) {
      const dt = o.dt + age;
      const x = w - (dt / span) * w;
      if (x < -4 || x > w + 4) continue;
      const hh = (0.25 + 0.75 * (o.s / (maxS || 1))) * (h - 20 * dpr);
      const fresh = Math.max(0, 1 - dt / 0.35);
      ctx.fillStyle = fresh > 0 ? `rgba(255, ${Math.round(45 + 200 * (1 - fresh))}, ${Math.round(58 + 190 * (1 - fresh))}, 1)` : 'rgba(255,255,255,0.85)';
      const bw = 3 * dpr;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x - bw / 2, h - 10 * dpr - hh, bw, hh, bw / 2) : ctx.rect(x - bw / 2, h - 10 * dpr - hh, bw, hh);
      ctx.fill();
    }
  }

  summary() {
    const v = this.displayBpm;
    return v ? `${v.toFixed(1)} BPM` : '—';
  }
}
