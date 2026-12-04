// Microphone → MediaStream → AudioContext → AudioWorklet → (main thread relay) → analysis Worker.
// Explicit state machine:
//   idle → requesting → starting → listening → analyzing → idle
//                 ↘ error (from any step)            (stop during "requesting" aborts cleanly)

import workletUrl from './capture.worklet.js?url';

export const STATES = ['idle', 'requesting', 'starting', 'listening', 'analyzing', 'error'];

const ERRORS = {
  insecure: 'The microphone needs a secure (HTTPS) connection.',
  unsupported: 'This browser cannot access the microphone.',
  denied: 'Microphone access was denied. Allow it for this site in Settings › Safari › Microphone (or in the site settings), then try again.',
  nomic: 'No microphone was found.',
  busy: 'The microphone is being used by another app.',
  audio: 'Audio could not be started on this device.',
  engine: 'The analysis engine failed to load.',
};

export class AudioEngine {
  constructor() {
    this.state = 'idle';
    this.listeners = {};
    this.ctx = null;
    this.stream = null;
    this.analyser = null;
    this.node = null;
    this.mute = null;
    this.source = null;
    this.wakeLock = null;
    this.workletLoaded = false;
    this.abortRequested = false;
    this.settings = null;
    this.mode = 'sample';
    this.profile = 'mpc';
    this.worker = new Worker(new URL('./analysis.worker.js', import.meta.url), { type: 'module' });
    this.ready = new Promise((resolve, reject) => {
      this._readyResolve = resolve;
      this._readyReject = reject;
    });
    this.worker.onmessage = (e) => this.onWorker(e.data);
    this.worker.onerror = (e) => {
      this._readyReject(e);
      this.fail('engine', e.message);
    };
    // Warm up Essentia (WASM compile) in the background so the first listen starts instantly.
    this.worker.postMessage({ type: 'init' });
  }

  on(type, fn) {
    (this.listeners[type] ||= []).push(fn);
    return () => (this.listeners[type] = this.listeners[type].filter((f) => f !== fn));
  }

  emit(type, data) {
    (this.listeners[type] || []).forEach((fn) => fn(data));
  }

  setState(s, detail) {
    this.state = s;
    this.emit('state', { state: s, ...detail });
  }

  onWorker(msg) {
    if (msg.type === 'ready') this._readyResolve(msg.version);
    else if (msg.type === 'snapshot' && this.state === 'listening') this.emit('snapshot', msg.snapshot);
    else if (msg.type === 'final') this._final?.(msg.snapshot);
    else if (msg.type === 'error') {
      console.error('[ROOT worker]', msg.message);
      if (this.state === 'listening' || this.state === 'starting') this.fail('engine', msg.message);
    }
  }

  setMode(mode) {
    this.mode = mode;
    this.worker.postMessage({ type: 'mode', mode });
  }

  setProfile(profile) {
    this.profile = profile;
    this.worker.postMessage({ type: 'profile', profile });
  }

  /**
   * Must be called synchronously from a user gesture (pointerdown / click / key) so that iOS
   * allows the AudioContext to start.
   */
  async start() {
    if (this.state !== 'idle' && this.state !== 'error') return;
    this.abortRequested = false;
    this.setState('requesting');

    // 1 — AudioContext created/resumed inside the gesture.
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC({ latencyHint: 'interactive' });
        this.ctx.onstatechange = () => this.onContextState();
      }
      this.ctx.resume?.();
    } catch (err) {
      return this.fail('audio', err.message);
    }

    // 2 — Microphone permission & stream.
    if (!window.isSecureContext) return this.fail('insecure');
    if (!navigator.mediaDevices?.getUserMedia) return this.fail('unsupported');
    const preferred = {
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 1 },
      },
      video: false,
    };
    try {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia(preferred);
      } catch (err) {
        // Constraints are preferences, not requirements.
        if (err.name === 'OverconstrainedError' || err.name === 'TypeError') {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        } else throw err;
      }
    } catch (err) {
      const key = err.name === 'NotAllowedError' || err.name === 'SecurityError' ? 'denied' : err.name === 'NotFoundError' ? 'nomic' : err.name === 'NotReadableError' ? 'busy' : 'audio';
      return this.fail(key, err.message);
    }
    if (this.abortRequested) {
      this.releaseStream();
      this.setState('idle');
      return;
    }

    // 3 — Audio graph.
    this.setState('starting');
    try {
      await this.ready;
      await this.ctx.resume();
      const ctx = this.ctx;
      const track = this.stream.getAudioTracks()[0];
      this.settings = { ...(track.getSettings?.() || {}), contextRate: ctx.sampleRate };
      track.onended = () => this.stop('ended');
      track.onmute = () => {
        // iOS mutes the track when another app takes the audio session.
        if (this.state === 'listening') this.stop('interrupted');
      };

      this.source = ctx.createMediaStreamSource(this.stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0.55;
      this.analyser.minDecibels = -100;
      this.analyser.maxDecibels = -10;
      // Silent sink: keeps nodes pulled by the graph without ever playing the mic back.
      this.mute = ctx.createGain();
      this.mute.gain.value = 0;
      this.mute.connect(ctx.destination);
      this.source.connect(this.analyser);
      this.analyser.connect(this.mute);

      this.worker.postMessage({ type: 'start', sampleRate: ctx.sampleRate, mode: this.mode, profile: this.profile });

      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        if (!this.workletLoaded) {
          await ctx.audioWorklet.addModule(workletUrl);
          this.workletLoaded = true;
        }
        this.node = new AudioWorkletNode(ctx, 'root-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        this.node.port.onmessage = (e) => this.worker.postMessage({ type: 'audio', data: e.data }, [e.data.buffer]);
      } else {
        // Fallback for engines without AudioWorklet.
        this.node = ctx.createScriptProcessor(2048, 1, 1);
        this.node.onaudioprocess = (e) => {
          const data = new Float32Array(e.inputBuffer.getChannelData(0));
          this.worker.postMessage({ type: 'audio', data }, [data.buffer]);
        };
      }
      this.source.connect(this.node);
      this.node.connect(this.mute);
    } catch (err) {
      this.teardown();
      return this.fail('audio', err.message);
    }
    if (this.abortRequested) return this.stop('released');
    this.acquireWakeLock();
    this.startedAt = performance.now();
    this.setState('listening', { settings: this.settings });
  }

  /** Stop listening, finalize the analysis and keep the results. */
  async stop(reason = 'user') {
    if (this.state === 'requesting') {
      this.abortRequested = true;
      return;
    }
    if (this.state === 'starting') {
      this.abortRequested = true;
      return;
    }
    if (this.state !== 'listening') return;
    this.setState('analyzing', { reason });
    this.teardown();
    const final = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 4000);
      this._final = (snap) => {
        clearTimeout(timer);
        resolve(snap);
      };
      this.worker.postMessage({ type: 'finalize' });
    });
    this._final = null;
    this.emit('final', { snapshot: final, reason });
    this.setState('idle', { reason });
    // Let iOS release the audio session while idle.
    this.ctx?.suspend?.().catch(() => {});
  }

  teardown() {
    try {
      if (this.node?.port) this.node.port.postMessage('stop');
      this.node?.disconnect();
      this.source?.disconnect();
      this.analyser?.disconnect();
      this.mute?.disconnect();
    } catch {}
    this.node = this.source = this.mute = null;
    this.releaseStream();
    this.releaseWakeLock();
  }

  releaseStream() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => {
        t.onended = t.onmute = null;
        t.stop();
      });
      this.stream = null;
    }
  }

  onContextState() {
    const s = this.ctx?.state;
    // Safari reports 'interrupted' (phone call, Siri, other audio app).
    if (this.state === 'listening' && (s === 'interrupted' || s === 'suspended' || s === 'closed')) this.stop('interrupted');
  }

  async acquireWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener?.('release', () => (this.wakeLock = null));
      }
    } catch {
      this.wakeLock = null; // not supported / denied → fine
    }
  }

  releaseWakeLock() {
    this.wakeLock?.release?.().catch(() => {});
    this.wakeLock = null;
  }

  fail(key, detail) {
    this.teardown();
    this.setState('error', { error: key, message: ERRORS[key] || ERRORS.audio, detail });
  }
}
