// Small shared helpers: icons, haptics, prefs, toast, canvas sizing.
import {
  createElement,
  ChevronDown,
  RotateCcw,
  Library,
  BookmarkPlus,
  Eraser,
  Trash2,
  X,
  ScanLine,
  ArrowRight,
  Minus,
  Plus,
  MicOff,
  Lock,
  Mic,
  ChevronsUpDown,
  Ellipsis,
  Check,
  Speaker,
  AudioLines,
} from 'lucide';
import { gsap, d } from './motion.js';

const ICONS = { ChevronDown, RotateCcw, Library, BookmarkPlus, Eraser, Trash2, X, ScanLine, ArrowRight, Minus, Plus, MicOff, Lock, Mic, ChevronsUpDown, Ellipsis, Check, Speaker, AudioLines };

export function icon(name, attrs = {}) {
  const svg = createElement(ICONS[name], { class: 'lucide', 'aria-hidden': 'true', ...attrs });
  return svg;
}

export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (el.querySelector('svg')) return;
    const name = el.dataset.icon;
    if (ICONS[name]) el.prepend(icon(name));
  });
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ── Haptics ─────────────────────────────────────────────────────────────
// navigator.vibrate where available; on iOS Safari (no Vibration API) toggling a native
// <input type="checkbox" switch> produces the system haptic on iOS 18+. Must run in a gesture.
let switchLabel = null;
export function haptic(strength = 'light') {
  try {
    if (navigator.vibrate) {
      navigator.vibrate(strength === 'heavy' ? 18 : strength === 'medium' ? 12 : 7);
      return;
    }
    if (!switchLabel) {
      switchLabel = document.createElement('label');
      switchLabel.setAttribute('aria-hidden', 'true');
      switchLabel.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      input.tabIndex = -1;
      switchLabel.appendChild(input);
      document.body.appendChild(switchLabel);
    }
    switchLabel.click();
  } catch {}
}

// ── Preferences (localStorage, defensive) ───────────────────────────────
const PREFS_KEY = 'root:prefs:v1';
const defaults = { mode: 'sample', profile: 'mpc', collapsed: {}, calcMode: 'repitch' };
export function loadPrefs() {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return { ...defaults };
  }
}
export function savePrefs(p) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {}
}

// ── Toast ───────────────────────────────────────────────────────────────
let toastTimer = null;
export function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  clearTimeout(toastTimer);
  if (!el._init) {
    gsap.set(el, { xPercent: -50, yPercent: -180 });
    el._init = true;
  }
  gsap.to(el, { yPercent: 0, duration: d(0.6), ease: 'elastic.out(1, 0.7)', overwrite: true });
  toastTimer = setTimeout(() => gsap.to(el, { yPercent: -180, duration: d(0.35), ease: 'power3.in' }), 2600);
}

// ── Canvas helper ───────────────────────────────────────────────────────
// Element sizes are cached and refreshed by a ResizeObserver, so render loops never force a
// synchronous layout (getBoundingClientRect / clientWidth every frame causes jank on iOS).
const sizes = new WeakMap();
const ro = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver((entries) => {
      for (const e of entries) sizes.set(e.target, { width: e.contentRect.width, height: e.contentRect.height });
    })
  : null;
export function sizeOf(el) {
  let s = sizes.get(el);
  if (!s) {
    const r = el.getBoundingClientRect();
    s = { width: r.width, height: r.height };
    sizes.set(el, s);
    ro?.observe(el);
  }
  return s;
}

export function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = sizeOf(canvas);
  const w = Math.max(1, Math.round(r.width * dpr));
  const h = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h, dpr, cw: r.width, ch: r.height };
}

export function fmt(n, digits = 1) {
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
}
