/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class CalmedCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = false;
    this.phase = 0;
    this.sum = 0;
    this.count = 0;
    this.frame = new Int16Array(1600);
    this.size = 0;
    this.port.onmessage = ({ data }) => {
      if (data === 'resume') this.active = true;
      if (data === 'pause' || data === 'finish') {
        this.active = false;
        this.flush();
        this.port.postMessage(data);
      }
    };
  }

  flush() {
    if (!this.size) return;
    const chunk = this.frame.slice(0, this.size);
    this.port.postMessage(chunk.buffer, [chunk.buffer]);
    this.size = 0;
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    let peak = 0;
    for (const value of samples) {
      peak = Math.max(peak, Math.abs(value));
      if (!this.active) continue;
      this.sum += value;
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      const mean = Math.max(-1, Math.min(1, this.sum / this.count));
      this.frame[this.size++] = Math.round(mean * 32767);
      this.phase -= sampleRate;
      this.sum = 0;
      this.count = 0;
      if (this.size === this.frame.length) this.flush();
    }
    this.peak = Math.max(peak, this.peak ?? 0);
    this.meterSamples = (this.meterSamples ?? 0) + samples.length;
    if (this.meterSamples >= sampleRate / 10) {
      this.port.postMessage(this.peak);
      this.peak = 0;
      this.meterSamples = 0;
    }
    return true;
  }
}

registerProcessor('calmed-capture', CalmedCapture);
