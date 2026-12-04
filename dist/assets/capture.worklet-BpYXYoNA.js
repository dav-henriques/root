// AudioWorklet: collects mono microphone samples into 2048-sample blocks and posts them
// (transferring the buffer, no copy) to the main thread, which relays them to the analysis worker.
// Produces no audible output.

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.buf = new Float32Array(this.size);
    this.pos = 0;
    this.active = true;
    this.port.onmessage = (e) => {
      if (e.data === 'stop') this.active = false;
    };
  }

  process(inputs) {
    if (!this.active) return false;
    const input = inputs[0];
    if (input && input.length) {
      const ch0 = input[0];
      const ch1 = input.length > 1 ? input[1] : null;
      for (let i = 0; i < ch0.length; i++) {
        this.buf[this.pos++] = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
        if (this.pos === this.size) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(this.size);
          this.pos = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('root-capture', CaptureProcessor);
