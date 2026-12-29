// Yedek ses hattının ses iş parçacığındaki iki ucu: mikrofonu 16 kHz'e indiren "tap" ve
// ağdan gelen parçaları kesintisiz çalan "play".

const RATE = 16000;
const BLOCK = 1280; // 80 ms

class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE;
    this.pos = 0;
    this.prev = 0;
    this.out = new Int16Array(BLOCK);
    this.fill = 0;
  }
  process([input]) {
    const x = input[0];
    if (!x) return true;
    for (let i = 0; i < x.length; i++) {
      // Çıkış örneği iki giriş örneğinin arasına düşer
      while (this.pos <= 1) {
        const y = this.prev + (x[i] - this.prev) * this.pos;
        this.out[this.fill++] = Math.max(-1, Math.min(1, y)) * 32767;
        this.pos += this.step;
        if (this.fill === BLOCK) {
          this.port.postMessage(this.out.slice());
          this.fill = 0;
        }
      }
      this.pos -= 1;
      this.prev = x[i];
    }
    return true;
  }
}

class Play extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = RATE * 4;
    this.ring = new Float32Array(this.size);
    this.write = 0;
    this.read = 0;
    this.wait = 0.18 * RATE; // ağ dalgalanmasına karşı pay; ses kesilirse büyür
    this.going = false;
    this.ended = false;
    this.port.onmessage = ({ data: { pcm, end } }) => {
      for (const v of pcm) this.ring[this.write++ % this.size] = v / 32768;
      this.ended = end;
      // Birikme olursa gecikme büyümesin: eskisini atla
      if (this.write - this.read > this.wait + 0.5 * RATE) this.read = this.write - this.wait;
    };
  }
  process(_, [output]) {
    const y = output[0];
    const step = RATE / sampleRate;
    if (!this.going && this.write - this.read > 2 && (this.ended || this.write - this.read >= this.wait)) this.going = true;
    for (let i = 0; i < y.length && this.going; i++) {
      const k = Math.floor(this.read);
      if (k + 1 >= this.write) {
        this.going = false;
        if (!this.ended) this.wait = Math.min(0.5 * RATE, this.wait + 0.06 * RATE);
        break;
      }
      const a = this.ring[k % this.size];
      y[i] = a + (this.ring[(k + 1) % this.size] - a) * (this.read - k);
      this.read += step;
    }
    return true;
  }
}

registerProcessor('tap', Tap);
registerProcessor('play', Play);
