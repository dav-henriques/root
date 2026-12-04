import '@fontsource-variable/inter';
import '@fontsource-variable/unbounded/wght.css';
import './styles/main.css';
import { AudioEngine } from './audio/engine.js';
import { gsap, d, reduced, pressable } from './ui/motion.js';
import { $, $$, hydrateIcons, loadPrefs, savePrefs, toast, haptic } from './ui/util.js';
import { ModuleManager } from './ui/modules.js';
import { ListenButton } from './ui/listenButton.js';
import { SignalView, KeyView, ChordView, TunerView, TempoView } from './ui/views.js';
import { SpectrumView } from './ui/spectrum.js';
import { CalcView, TapView, moveThumb } from './ui/calc.js';
import { SessionsSheet } from './ui/sessions.js';
import { LiveIsland } from './ui/island.js';
import { PITCH_CLASSES } from './dsp/notes.js';
import { scaleNotes } from './theory/music.js';

hydrateIcons();
const prefs = loadPrefs();
const persist = () => savePrefs(prefs);

const engine = new AudioEngine();
const modules = new ModuleManager(prefs, persist);
modules.onLayout = () => {
  spectrum.dirty = true;
  kick(1500);
};
const signal = new SignalView();
const keyView = new KeyView();
const chordView = new ChordView({
  onClear: () => {
    haptic('light');
    chordView.clearTimeline();
    engine.worker.postMessage({ type: 'clearTimeline' });
    if (results) results.timeline = [];
  },
});
const tunerView = new TunerView();
const tempoView = new TempoView({ onAlt: () => kick() });
const spectrum = new SpectrumView();
const calc = new CalcView(prefs, persist);
const tap = new TapView({
  onUse: (bpm) => {
    calc.fill({ bpm });
    revealModule('transpose');
    toast(`${bpm.toFixed(1)} BPM sent to Transpose`);
  },
});

let results = null; // last finished (or running) analysis
let listening = false;

// ── Listen button ─────────────────────────────────────────────────────────
const listen = new ListenButton({
  el: $('#listen'),
  wave: $('#listenWave'),
  hint: $('#listenHint'),
  time: $('#listenTime'),
  onStart: () => {
    clearResultsView();
    engine.start();
  },
  onStop: () => engine.stop('user'),
});

engine.on('state', ({ state, reason, message, settings }) => {
  listen.setState(state);
  listening = state === 'listening';
  $('#brandLed').classList.toggle('on', listening || state === 'requesting' || state === 'starting');
  $('#wmDot').classList.toggle('live', listening);
  $('#navDot').classList.toggle('on', listening);
  if (state === 'listening') {
    hideBanner();
    listen.setAnalyser(engine.analyser);
    spectrum.setAnalyser(engine.analyser, engine.ctx.sampleRate);
    const agc = settings?.autoGainControl === false ? 'raw input' : settings?.autoGainControl === true ? 'auto gain on' : 'gain unknown';
    signal.setStatus('Listening', `${(engine.ctx.sampleRate / 1000).toFixed(1)} kHz · ${agc}`);
  }
  if (state === 'requesting' || state === 'starting') signal.setStatus('Starting…', 'Allow microphone access if asked', 'Wait');
  if (state === 'analyzing') signal.setStatus('Analyzing', 'Consolidating the session…', 'Wait');
  if (state === 'idle') {
    listen.reset();
    listen.setAnalyser(null);
    spectrum.setAnalyser(null);
    signal.setStatus('Microphone off', results ? 'Results kept · tap to listen again' : 'Tap the red button to listen', 'Idle');
    signal.update(null, false);
    const msg = { background: 'Session ended — app left the foreground', interrupted: 'Session ended — audio was interrupted', ended: 'Session ended — microphone stopped' }[reason];
    if (msg) toast(msg);
  }
  if (state === 'error') {
    listen.reset();
    signal.setStatus('Microphone unavailable', 'See the message below', 'Error');
    signal.update(null, false);
    showBanner(message);
    haptic('heavy');
  }
  updateIsland();
  kick();
});

engine.on('snapshot', (snap) => applySnapshot(snap, true));
engine.on('final', ({ snapshot }) => {
  if (snapshot) applySnapshot(snapshot, false);
  updateSaveButton();
});

function applySnapshot(snap, live) {
  signal.update(snap.signal, live);
  if (snap.mode === 'sample') {
    keyView.update(snap, live);
    chordView.update(snap, live);
  }
  if (snap.mode === 'sample' || snap.mode === 'drums') tempoView.update(snap, live);
  if (snap.mode === 'instrument') tunerView.update(snap, live);
  results = {
    mode: snap.mode,
    key: keyView.current,
    bpm: tempoView.displayBpm,
    timeline: snap.timeline || [],
    tuner: snap.tuner,
  };
  refreshSummaries();
  updateIsland(live, snap);
  kick();
}

// ── Live Island ───────────────────────────────────────────────────────────
const island = new LiveIsland({ el: $('#liveIsland'), title: $('.nav-title') });
let lastSnap = null;
const fmtBpm = (b) => (b ? b.toFixed(1).replace(/\.0$/, '') : null);
function updateIsland(live = listening, snap = lastSnap) {
  if (snap) lastSnap = snap;
  const mode = prefs.mode;
  let values;
  if (mode === 'instrument') {
    const t = lastSnap?.tuner;
    const ok = t && t.status === 'ok';
    const c = ok ? Math.round(t.cents) : null;
    values = [ok ? `${t.note}${t.octave}` : null, ok ? `${c > 0 ? '+' : c < 0 ? '−' : '±'}${Math.abs(c)}¢` : null, ok ? t.freq.toFixed(1) : null];
  } else if (mode === 'drums') {
    const t = lastSnap?.tempo;
    values = [fmtBpm(tempoView.displayBpm), t?.regularity != null ? `${Math.round(t.regularity * 100)}%` : null, lastSnap?.onsets ? String(lastSnap.onsets.length) : null];
  } else {
    const k = keyView.current;
    const tl = results?.timeline || [];
    const chord = live && lastSnap?.chord?.status === 'ok' ? lastSnap.chord.label : tl.length ? tl[tl.length - 1].label : null;
    values = [k ? `${k.tonic} ${k.mode === 'minor' ? 'Min' : 'Maj'}` : null, fmtBpm(tempoView.displayBpm), chord];
  }
  const hasData = values.some(Boolean);
  island.update({ mode, values, live, active: live || hasData, time: $('#listenTime').textContent });
}

function clearResultsView() {
  results = null;
  lastSnap = null;
  keyView.clear();
  chordView.clear();
  tunerView.clear();
  tempoView.clear();
  updateSaveButton();
  refreshSummaries(true);
  updateIsland(false, null);
}

function currentRecord() {
  if (!results) return null;
  const k = results.key;
  const rec = {
    analysisMode: results.mode,
    key: k ? `${k.tonic} ${k.mode === 'minor' ? 'Minor' : 'Major'}` : null,
    tonic: k?.tonic || null,
    keyMode: k?.mode || null,
    scale: k ? scaleNotes(k.tonic, k.mode) : null,
    bpm: tempoView.displayBpm || null,
    progression: (results.timeline || []).map((c) => ({ label: c.label, dur: Math.round(c.dur * 10) / 10 })),
  };
  if (!rec.key && !rec.bpm && !rec.progression.length) return null;
  return rec;
}

function updateSaveButton() {
  const ok = !listening && !!currentRecord();
  const btn = $('#saveBtn');
  if (btn.disabled === !ok) return;
  btn.disabled = !ok;
  btn.classList.toggle('ready', ok);
  if (ok) gsap.fromTo(btn, { scale: 0.7 }, { scale: 1, duration: d(0.8), ease: 'elastic.out(1.2, 0.4)' });
}

let lastSummary = 0;
function refreshSummaries(force) {
  const now = performance.now();
  if (!force && now - lastSummary < 250) return;
  lastSummary = now;
  modules.setSummary('key', keyView.summary());
  modules.setSummary('chords', chordView.summary(results?.timeline));
  modules.setSummary('tuner', tunerView.summary());
  modules.setSummary('tempo', tempoView.summary());
  modules.setSummary('spectrum', spectrum.summary());
  modules.setSummary('transpose', calc.summary());
  modules.setSummary('tap', tap.summary());
}

// ── Mode & profile ────────────────────────────────────────────────────────
const modeSeg = $('#modeSeg');
function setMode(mode, animate = true) {
  prefs.mode = mode;
  persist();
  const btns = $$('button', modeSeg);
  const active = btns.find((b) => b.dataset.mode === mode);
  btns.forEach((b) => {
    b.classList.toggle('active', b === active);
    b.setAttribute('aria-selected', String(b === active));
  });
  moveThumb(modeSeg, active, animate);
  // If the user is deep in the page, bring the mode control into view first.
  const segTop = modeSeg.getBoundingClientRect().top + window.scrollY - 70;
  if (animate && window.scrollY > segTop) window.scrollTo({ top: Math.max(0, segTop), behavior: reduced ? 'auto' : 'smooth' });
  modules.setMode(mode, animate);
  engine.setMode(mode);
  if (typeof island !== 'undefined') updateIsland();
  kick(1500);
}
$$('button', modeSeg).forEach((b) =>
  b.addEventListener('click', () => {
    if (b.classList.contains('active')) return;
    haptic('light');
    setMode(b.dataset.mode);
    if (listening) toast(`${b.textContent} analysis`);
  }),
);

// ── Header menu (profile, sessions, clear) ───────────────────────────────
const menu = $('#menu');
const menuBtn = $('#menuBtn');
function openMenu() {
  if (!menu.hidden) return closeMenu();
  haptic('light');
  menu.hidden = false;
  menuBtn.setAttribute('aria-expanded', 'true');
  gsap.killTweensOf(menu);
  gsap.fromTo(menu, { opacity: 0, scale: 0.6, filter: 'blur(8px)' }, { opacity: 1, scale: 1, filter: 'blur(0px)', duration: d(0.38), ease: 'expo.out', clearProps: 'filter' });
  gsap.fromTo(menu.children, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: d(0.3), stagger: 0.02, ease: 'power2.out', delay: 0.04 });
}
function closeMenu() {
  if (menu.hidden) return;
  menuBtn.setAttribute('aria-expanded', 'false');
  gsap.to(menu, { opacity: 0, scale: 0.85, duration: d(0.16), ease: 'power2.in', onComplete: () => (menu.hidden = true) });
}
menuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openMenu();
});
document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !menu.contains(e.target) && !menuBtn.contains(e.target)) closeMenu();
});
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenu());

function setProfile(p, announce) {
  prefs.profile = p;
  persist();
  $$('.menu-item[data-profile]').forEach((b) => {
    const on = b.dataset.profile === p;
    b.classList.toggle('checked', on);
    b.setAttribute('aria-checked', String(on));
  });
  $('#profileDot').classList.toggle('general', p === 'general');
  const text = $('#profileLabel');
  const label = p === 'mpc' ? 'MPC Speaker' : 'General';
  if (announce && text.textContent !== label) {
    gsap.to(text, {
      opacity: 0, y: -5, duration: d(0.12), ease: 'power2.in',
      onComplete: () => {
        text.textContent = label;
        gsap.fromTo(text, { opacity: 0, y: 5 }, { opacity: 1, y: 0, duration: d(0.35), ease: 'expo.out' });
      },
    });
    toast(p === 'mpc' ? 'MPC Speaker profile' : 'General profile');
  } else text.textContent = label;
  engine.setProfile(p);
}
$$('.menu-item[data-profile]').forEach((b) =>
  b.addEventListener('click', () => {
    haptic('light');
    setProfile(b.dataset.profile, true);
    setTimeout(closeMenu, 120);
  }),
);
$('#menuSessions').addEventListener('click', () => {
  closeMenu();
  sheet.open();
});

// ── Misc controls ─────────────────────────────────────────────────────────
$('#clearBtn').addEventListener('click', () => {
  closeMenu();
  if (listening) return toast('Stop listening to clear results');
  haptic('light');
  clearResultsView();
  toast('Results cleared');
});

$('#useAnalysis').addEventListener('click', () => {
  const k = keyView.current;
  const bpm = tempoView.displayBpm;
  if (!k && !bpm) return toast('No analysis yet — listen to a sample first');
  calc.fill({ bpm, tonic: k?.tonic, mode: k?.mode });
  haptic('light');
  toast('Filled from last analysis');
});

const sheet = new SessionsSheet({ getCurrent: currentRecord });
$('#sessionsBtn').addEventListener('click', () => {
  haptic('light');
  sheet.open();
});
$('#saveBtn').addEventListener('click', () => {
  haptic('light');
  sheet.open({ saving: true });
});

function revealModule(id) {
  if (modules.isCollapsed(id)) modules.toggle(id);
  const el = document.querySelector(`[data-module="${id}"]`);
  setTimeout(() => el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }), 120);
}

// ── Banner ────────────────────────────────────────────────────────────────
function showBanner(text) {
  const b = $('#banner');
  $('#bannerText').textContent = text;
  if (!b.hidden) return;
  b.hidden = false;
  gsap.fromTo(b, { height: 0, opacity: 0, marginTop: 0 }, { height: 'auto', opacity: 1, marginTop: 12, duration: d(0.5), ease: 'expo.out' });
}
function hideBanner() {
  const b = $('#banner');
  if (b.hidden) return;
  gsap.to(b, { height: 0, opacity: 0, marginTop: 0, duration: d(0.3), ease: 'power2.in', onComplete: () => (b.hidden = true) });
}
$('#bannerClose').addEventListener('click', hideBanner);

// ── Lifecycle: never listen in the background ─────────────────────────────
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (engine.state === 'listening' || engine.state === 'starting' || engine.state === 'requesting')) engine.stop('background');
});
window.addEventListener('pagehide', () => engine.stop('background'));

// ── Render loop (sleeps when idle) ────────────────────────────────────────
let raf = 0;
let lastT = 0;
let awakeUntil = 0;
function kick(ms = 2500) {
  awakeUntil = Math.max(awakeUntil, performance.now() + ms);
  if (!raf) {
    lastT = performance.now();
    raf = requestAnimationFrame(frame);
  }
}
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const active = listening || engine.state === 'analyzing';
  listen.render(now, dt);
  if (modules.isLive('key')) keyView.render(dt);
  if (modules.isLive('tuner')) tunerView.render(dt);
  if (modules.isLive('tempo')) tempoView.render(listening);
  if (modules.isLive('spectrum')) spectrum.render(listening, dt);
  if (listening) refreshSummaries();
  if (active || now < awakeUntil) raf = requestAnimationFrame(frame);
  else raf = 0;
}
$('#modules').addEventListener('pointerdown', () => kick());
window.addEventListener('resize', () => {
  moveThumb(modeSeg, modeSeg.querySelector('button.active'), false);
  moveThumb($('#calcSeg'), $('#calcSeg button.active'), false);
  kick();
});

// ── Boot ──────────────────────────────────────────────────────────────────
setProfile(prefs.profile, false);
setMode(prefs.mode, false);
refreshSummaries(true);
updateSaveButton();
engine.ready.catch(() => showBanner('The analysis engine failed to load. Reload the app.'));

function intro() {
  gsap.set('#app', { opacity: 1 });
  if (reduced) return;
  const visibleModules = $$('.module').filter((m) => !m.hidden);
  const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
  tl.from('.wm span', { yPercent: 115, duration: 0.95, stagger: 0.07 }, 0.05)
    .from('.brand-sub', { opacity: 0, y: 8, filter: 'blur(6px)', duration: 0.8, clearProps: 'filter' }, 0.3)
    .fromTo('#menuBtn', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.7, ease: 'back.out(2)', clearProps: 'transform,opacity' }, 0.25)
    .from('.mic-card', { opacity: 0, y: 16, scale: 0.97, filter: 'blur(8px)', duration: 0.9, clearProps: 'filter,transform' }, 0.3)
    .fromTo('#brandLed', { scale: 0 }, { scale: 1, duration: 0.8, ease: 'elastic.out(1.3, 0.45)', clearProps: 'transform' }, 0.5)
    .from('#modeSeg', { opacity: 0, y: 12, scale: 0.97, filter: 'blur(8px)', duration: 0.8, clearProps: 'filter' }, 0.36)
    .from(visibleModules, { opacity: 0, y: 40, scale: 0.96, filter: 'blur(10px)', duration: 1, stagger: 0.07, clearProps: 'filter,transform' }, 0.45)
    .from('.island', { y: 120, scale: 0.8, duration: 1.1, ease: 'elastic.out(1, 0.7)' }, 0.5)
    .from('.listen-core', { scale: 0, duration: 1.1, ease: 'elastic.out(1.1, 0.45)' }, 0.75)
    .from('.listen-ring', { scale: 0.4, opacity: 0, duration: 0.9, ease: 'back.out(2)' }, 0.68)
    .fromTo('.island-btn', { scale: 0.3, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.8, stagger: 0.08, ease: 'elastic.out(1, 0.6)', clearProps: 'transform,opacity,visibility' }, 0.8);
}

// iOS large title → compact nav bar when the hero scrolls away.
{
  const nav = $('#nav');
  let shown = false;
  const io = new IntersectionObserver(([e]) => {
    const show = !e.isIntersecting;
    if (show === shown) return;
    shown = show;
    island.setNavShown(show);
    gsap.to(nav, { autoAlpha: show ? 1 : 0, duration: d(0.25), ease: 'power2.out' });
    gsap.fromTo('.nav-title', { y: show ? 8 : 0 }, { y: show ? 0 : 8, duration: d(0.35), ease: 'expo.out' });
  }, { rootMargin: '-40px 0px 0px 0px', threshold: 0 });
  io.observe($('.hero-row'));
}
intro();
$$('.island-btn').forEach((b) => pressable(b, 0.86));
kick(3000);

// ── Optional FPS readout: open the app with ?fps to see it ────────────────
if (new URLSearchParams(location.search).has('fps')) {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:8px;top:calc(env(safe-area-inset-top,0px) + 6px);z-index:99;font:600 12px ui-monospace,monospace;color:#30d158;background:rgba(0,0,0,.75);padding:4px 7px;border-radius:7px;pointer-events:none';
  document.body.appendChild(el);
  let n = 0, t0 = performance.now(), worst = 0, last = t0;
  const tick = (t) => {
    n++;
    worst = Math.max(worst, t - last);
    last = t;
    if (t - t0 >= 1000) {
      el.textContent = `${Math.round((n * 1000) / (t - t0))} fps · worst ${Math.round(worst)} ms`;
      n = 0;
      worst = 0;
      t0 = t;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ── PWA ───────────────────────────────────────────────────────────────────
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// Expose for debugging in development only.
if (import.meta.env.DEV) window.__root = { engine, PITCH_CLASSES, gsap };
