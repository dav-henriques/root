// Local session memory (localStorage; small JSON records, never audio) + bottom sheet UI.
import { gsap, d, reduced } from './motion.js';
import { $, icon, haptic, toast } from './util.js';

const KEY = 'root:sessions:v1';

export function loadSessions() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
}

function storeSessions(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 200)));
    return true;
  } catch {
    return false;
  }
}

export class SessionsSheet {
  constructor({ getCurrent }) {
    this.getCurrent = getCurrent;
    this.sheet = $('#sheet');
    this.scrim = $('#scrim');
    this.list = $('#sessionList');
    this.form = $('#saveForm');
    this.name = $('#saveName');
    this.preview = $('#savePreview');
    $('#sheetClose').addEventListener('click', () => this.close());
    this.scrim.addEventListener('click', () => this.close());
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.save();
    });
    this.bindDrag();
    document.addEventListener('keydown', (e) => e.key === 'Escape' && this.isOpen && this.close());
  }

  get isOpen() {
    return !this.sheet.hidden;
  }

  open({ saving = false } = {}) {
    const cur = saving ? this.getCurrent() : null;
    this.form.hidden = !cur;
    if (cur) {
      this.preview.textContent = describe(cur);
      const n = loadSessions().length + 1;
      this.name.value = `Sample ${n}${cur.key ? ' · ' + cur.key : ''}`;
    }
    this.renderList();
    this.sheet.hidden = false;
    this.scrim.hidden = false;
    gsap.killTweensOf([this.sheet, this.scrim]);
    gsap.fromTo(this.scrim, { opacity: 0 }, { opacity: 1, duration: d(0.35) });
    gsap.fromTo(this.sheet, { yPercent: 100 }, { yPercent: 0, duration: d(0.65), ease: 'expo.out' });
    gsap.fromTo(this.sheet.querySelectorAll('.sheet-head, .save-form, .session'), { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: d(0.6), ease: 'expo.out', stagger: 0.035, delay: 0.08 });
    gsap.to('#app', { scale: 0.965, borderRadius: 18, filter: 'brightness(0.7)', duration: d(0.6), ease: 'expo.out', transformOrigin: '50% 0%' });
  }

  close() {
    if (!this.isOpen) return;
    document.activeElement?.blur?.();
    gsap.to(this.scrim, { opacity: 0, duration: d(0.3) });
    gsap.to(this.sheet, {
      yPercent: 100, duration: d(0.42), ease: 'power3.in',
      onComplete: () => {
        this.sheet.hidden = true;
        this.scrim.hidden = true;
        gsap.set(this.sheet, { clearProps: 'transform' });
      },
    });
    gsap.to('#app', { scale: 1, borderRadius: 0, filter: 'brightness(1)', duration: d(0.6), ease: 'expo.out', clearProps: 'transform,filter,borderRadius' });
  }

  save() {
    const cur = this.getCurrent();
    if (!cur) return;
    const rec = { id: Date.now().toString(36), name: this.name.value.trim() || 'Untitled', date: new Date().toISOString(), ...cur };
    const list = loadSessions();
    list.unshift(rec);
    if (!storeSessions(list)) return toast('Could not save — storage unavailable');
    haptic('medium');
    this.form.hidden = true;
    this.renderList(rec.id);
    toast('Analysis saved');
  }

  remove(id) {
    const list = loadSessions().filter((s) => s.id !== id);
    storeSessions(list);
    const li = this.list.querySelector(`[data-id="${id}"]`);
    if (li && !reduced) {
      gsap.to(li, { x: 40, opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0, duration: 0.35, ease: 'power3.in', onComplete: () => this.renderList() });
    } else this.renderList();
  }

  renderList(highlight) {
    const list = loadSessions();
    this.list.innerHTML = '';
    if (!list.length) {
      this.list.innerHTML = '<li class="session-empty">No saved analyses yet.<br>Listen to a sample, then tap the bookmark.</li>';
      return;
    }
    for (const s of list) {
      const li = document.createElement('li');
      li.className = 'session';
      li.dataset.id = s.id;
      const date = new Date(s.date);
      li.innerHTML = `<h3></h3><time></time><div class="meta"></div><div class="prog"></div>`;
      li.querySelector('h3').textContent = s.name;
      li.querySelector('time').textContent = date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      li.querySelector('time').dateTime = s.date;
      li.querySelector('.meta').textContent = [s.key, s.bpm ? `${s.bpm.toFixed(1)} BPM` : null, s.scale ? s.scale.join(' ') : null].filter(Boolean).join('  ·  ') || '—';
      const prog = li.querySelector('.prog');
      (s.progression || []).slice(0, 24).forEach((c) => {
        const sp = document.createElement('span');
        sp.textContent = c.label;
        prog.appendChild(sp);
      });
      const del = document.createElement('button');
      del.className = 'del icon-btn small';
      del.setAttribute('aria-label', `Delete ${s.name}`);
      del.appendChild(icon('Trash2'));
      del.addEventListener('click', () => this.remove(s.id));
      li.appendChild(del);
      this.list.appendChild(li);
      if (s.id === highlight) gsap.fromTo(li, { backgroundColor: 'rgba(232,33,43,0.18)' }, { backgroundColor: 'rgba(232,33,43,0)', duration: d(1.4), ease: 'power2.out' });
    }
  }

  // Drag the handle down to dismiss (velocity-aware).
  bindDrag() {
    const handle = $('#sheetHandle');
    let y0 = 0, t0 = 0, dy = 0, id = null;
    handle.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      y0 = e.clientY;
      t0 = performance.now();
      dy = 0;
      handle.setPointerCapture(id);
      gsap.killTweensOf(this.sheet);
    });
    handle.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      dy = Math.max(0, e.clientY - y0);
      gsap.set(this.sheet, { y: dy, yPercent: 0 });
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      const v = dy / Math.max(1, performance.now() - t0);
      if (dy > 120 || v > 0.6) {
        gsap.set(this.sheet, { y: 0, yPercent: (dy / this.sheet.offsetHeight) * 100 });
        this.close();
      } else gsap.to(this.sheet, { y: 0, duration: d(0.5), ease: 'elastic.out(1, 0.7)' });
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
}

function describe(c) {
  return [c.key || 'Key —', c.bpm ? `${c.bpm.toFixed(1)} BPM` : 'BPM —', c.scale ? c.scale.join(' ') : null, c.progression?.length ? c.progression.map((p) => p.label).join(' → ') : null]
    .filter(Boolean)
    .join('\n');
}
