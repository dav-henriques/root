// Tap-vs-hold gesture logic for the listen button (pure; DOM wiring lives in listenButton.js).
//   • Tap (release before holdMs) while idle → continuous session; next tap stops it.
//   • Press and hold → listen while held; release stops immediately.
//   • pointercancel during a fresh press: if it was already a hold → stop; if it was still a tap
//     (e.g. the iOS permission sheet stole the touch) → keep listening (latched).

export class PressController {
  constructor({ holdMs = 320, onStart, onStop, now = () => performance.now() }) {
    this.holdMs = holdMs;
    this.onStart = onStart;
    this.onStop = onStop;
    this.now = now;
    this.state = 'idle'; // idle | pressing-new | latched | pressing-latched
    this.t0 = 0;
  }

  down() {
    if (this.state === 'idle') {
      this.state = 'pressing-new';
      this.t0 = this.now();
      this.onStart();
    } else if (this.state === 'latched') {
      this.state = 'pressing-latched';
    }
  }

  up() {
    if (this.state === 'pressing-new') {
      if (this.now() - this.t0 < this.holdMs) this.state = 'latched';
      else this.stop();
    } else if (this.state === 'pressing-latched') {
      this.stop();
    }
  }

  cancel() {
    if (this.state === 'pressing-new') {
      if (this.now() - this.t0 >= this.holdMs) this.stop();
      else this.state = 'latched';
    } else if (this.state === 'pressing-latched') {
      this.state = 'latched';
    }
  }

  /** Keyboard / accessibility toggle. */
  toggle() {
    if (this.state === 'idle') {
      this.state = 'latched';
      this.onStart();
    } else this.stop();
  }

  /** Session ended for another reason (error, interruption, background). */
  reset() {
    this.state = 'idle';
  }

  get holding() {
    return this.state === 'pressing-new' && this.now() - this.t0 >= this.holdMs;
  }

  stop() {
    this.state = 'idle';
    this.onStop();
  }
}
