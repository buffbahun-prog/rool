// A silent output keeps capture running without playing the microphone back.
class SoundInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(1024);
    this.used = 0;
  }
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (samples) for (const sample of samples) {
      this.frame[this.used++] = sample;
      if (this.used === this.frame.length) {
        this.port.postMessage(this.frame);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("sound-input", SoundInput);
