// Runs on the audio thread: brings the microphone down to 16 kHz and passes it on 30 ms at a time.
class Listen extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const { rate, frame } = o.processorOptions;
    this.step = sampleRate / rate;
    this.frame = new Float32Array(frame);
    this.n = 0;
    this.sum = 0;
    this.count = 0;
    this.at = 0;
  }

  process([input]) {
    const x = input[0];
    if (!x) return true;
    for (let i = 0; i < x.length; i++) {
      // Averaging everything that falls into one output sample also keeps out what is too high to fit.
      this.sum += x[i];
      this.count++;
      this.at++;
      if (this.at >= this.step) {
        this.at -= this.step;
        this.frame[this.n++] = this.sum / this.count;
        this.sum = this.count = 0;
        if (this.n === this.frame.length) {
          this.port.postMessage(this.frame.slice());
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('listen', Listen);
