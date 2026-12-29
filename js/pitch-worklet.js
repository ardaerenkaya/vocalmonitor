// Ses perdesi (pitch) algılayıcı. AudioWorklet içinde, ses iş parçacığında çalışır.
// Yöntem: YIN. Önce ~24 kHz'e indirgenmiş sinyalde kaba arama, sonra tam hızda ince ayar.

const MIN_HZ = 65;
const MAX_HZ = 1400;
const HOP = 512;

export class PitchDetector {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.D = Math.max(1, Math.round(sampleRate / 24000));
    this.dsr = sampleRate / this.D;
    this.W = Math.round(this.dsr * 0.025);
    this.tauMax = Math.ceil(this.dsr / MIN_HZ) + 2;
    this.tauMin = Math.max(2, Math.floor(this.dsr / MAX_HZ));

    // Alçak geçiren süzgeç (indirgeme öncesi katlanmayı önler)
    const taps = 8 * this.D + 1;
    const mid = (taps - 1) / 2;
    const fc = 0.42 / this.D;
    this.fir = new Float32Array(taps);
    let sum = 0;
    for (let i = 0; i < taps; i++) {
      const n = i - mid;
      const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
      sum += this.fir[i] = sinc * (0.54 + 0.46 * Math.cos((Math.PI * n) / (mid + 1)));
    }
    for (let i = 0; i < taps; i++) this.fir[i] /= sum;

    this.nDec = this.W + this.tauMax + 1;
    this.N = this.nDec * this.D + taps;
    this.buf = new Float32Array(this.N);
    this.dec = new Float32Array(this.nDec);
    this.cmnd = new Float32Array(this.tauMax + 1);
    this.hpA = Math.exp((-2 * Math.PI * 45) / sampleRate);
    this.hpX = 0;
    this.hpY = 0;
    this.last = 0; // son kabul edilen frekans
    this.pending = 0; // onay bekleyen ani sıçrama
  }

  /** Yeni örnekleri ekler, {hz, rms} döndürür; ses yoksa hz = 0. */
  push(block) {
    const { buf, N } = this;
    const n = block.length;
    buf.copyWithin(0, n);
    let e = 0;
    for (let i = 0; i < n; i++) {
      const x = block[i];
      const y = this.hpA * (this.hpY + x - this.hpX);
      this.hpX = x;
      this.hpY = y;
      buf[N - n + i] = y;
      e += y * y;
    }
    const rms = Math.sqrt(e / n);
    const raw = rms > 0.0018 ? this.detect() : 0;
    return { hz: this.settle(raw), rms };
  }

  // Oktav atlaması gibi tek karelik hataları ele: büyük sıçrama ikinci karede onaylanmalı.
  settle(hz) {
    if (!hz) {
      this.last = this.pending = 0;
      return 0;
    }
    const near = (a, b) => a > 0 && Math.abs(Math.log2(a / b)) < 0.2;
    if (near(this.last, hz) || near(this.pending, hz)) {
      this.last = hz;
      this.pending = 0;
      return hz;
    }
    this.pending = hz;
    return 0;
  }

  detect() {
    const { buf, dec, fir, D, W, nDec, tauMax, tauMin, cmnd } = this;
    const taps = fir.length;
    for (let i = 0; i < nDec; i++) {
      let s = 0;
      const o = i * D;
      for (let k = 0; k < taps; k++) s += buf[o + k] * fir[k];
      dec[i] = s;
    }
    // Pencereyi tampona sondan hizala: gecikme en az olsun.
    let run = 0;
    cmnd[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0;
      const a = nDec - W - tau;
      for (let j = 0; j < W; j++) {
        const d = dec[a + j] - dec[a + j + tau];
        s += d * d;
      }
      run += s;
      cmnd[tau] = run > 0 ? (s * tau) / run : 1;
    }
    let tau = 0;
    for (let t = tauMin; t < tauMax; t++) {
      if (cmnd[t] < 0.15) {
        while (t + 1 < tauMax && cmnd[t + 1] < cmnd[t]) t++;
        tau = t;
        break;
      }
    }
    if (!tau) {
      let best = 0.26;
      for (let t = tauMin; t < tauMax; t++) {
        if (cmnd[t] < best) {
          best = cmnd[t];
          tau = t;
        }
      }
      if (!tau) return 0;
    }
    if (tau <= tauMin || tau >= tauMax - 1) return 0;
    const coarse = tau + vertex(cmnd[tau - 1], cmnd[tau], cmnd[tau + 1]);

    // İnce ayar: tam örnekleme hızında, birkaç periyot boyunca.
    const period = coarse * D;
    let p = this.refine(period, 1);
    if (!p) return 0;
    const mult = Math.min(4, Math.floor((this.sr * 0.012) / p));
    if (mult > 1) p = this.refine(p, mult) || p;
    const hz = this.sr / p;
    return hz >= MIN_HZ && hz <= MAX_HZ ? hz : 0;
  }

  refine(period, mult) {
    const { buf, N, D } = this;
    const c = Math.round(period * mult);
    const R = D + 1;
    const len = Math.min(Math.round(this.sr * 0.025), N - c - R - 1);
    let best = -1;
    let bv = Infinity;
    const v = [];
    for (let l = c - R; l <= c + R; l++) {
      let s = 0;
      const a = N - len - l;
      for (let j = 0; j < len; j++) {
        const d = buf[a + j] - buf[a + j + l];
        s += d * d;
      }
      v.push(s);
      if (s < bv) {
        bv = s;
        best = v.length - 1;
      }
    }
    if (best <= 0 || best >= v.length - 1) return 0;
    return (c - R + best + vertex(v[best - 1], v[best], v[best + 1])) / mult;
  }
}

function vertex(a, b, c) {
  const den = a - 2 * b + c;
  return den > 0 ? (0.5 * (a - c)) / den : 0;
}

if (typeof registerProcessor !== 'undefined') {
  registerProcessor(
    'pitch',
    class extends AudioWorkletProcessor {
      constructor() {
        super();
        this.det = new PitchDetector(sampleRate);
        this.block = new Float32Array(HOP);
        this.fill = 0;
      }
      process(inputs) {
        const ch = inputs[0][0];
        if (!ch) return true;
        for (let i = 0; i < ch.length; i++) {
          this.block[this.fill++] = ch[i];
          if (this.fill === HOP) {
            this.fill = 0;
            this.port.postMessage(this.det.push(this.block));
          }
        }
        return true;
      }
    },
  );
}
