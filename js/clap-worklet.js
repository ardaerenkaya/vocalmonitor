// Alkış algılayıcı. Ses iş parçacığında çalışır; zamanı ekran ya da ağ değil, örnek sayacı verir.
// Alkış: tiz bölgede birkaç ms'de fırlayan ve hemen sönen gürültü. Konuşmada patlamalı ünsüzün
// ardından ünlü, piyanoda uzun bir nota gelir; ikisi de "hemen sönme" sınamasında elenir.

const HOP = 128;
const LOW_CUT = 1800; // Hz
const RISE = 10; // tiz enerji, hemen öncesinin en az bu kadar katı (10 dB)
const MIN_LEVEL = 0.005; // tiz rms
const PEAK_MS = 12;
const CHECK_FROM = 45;
const CHECK_TO = 70;
const GAP_MS = 85; // iki alkış arası en az
const BRIGHT = 0.12; // ilk anda tiz enerjinin payı: masa ya da mikrofon tıkırtısı boğuktur

export class ClapDetector {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.ms = (HOP / sampleRate) * 1000;
    const w = (2 * Math.PI * LOW_CUT) / sampleRate;
    const al = Math.sin(w) / Math.SQRT2;
    const a0 = 1 + al;
    this.b0 = (1 + Math.cos(w)) / 2 / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - al) / a0;
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.past = []; // son ~40 ms'nin tiz enerjisi
    this.frame = 0;
    this.cand = null;
    this.restUntil = 20 / this.ms;
  }
  /** 128 örnek; alkış kesinleştiyse {t: saniye, p: güç}, yoksa null. Karar ~70 ms sonra, zaman ilk andan. */
  push(x) {
    const n = x.length;
    let eh = 0;
    let ef = 0;
    let top = 0;
    const hp = (this.hp ??= new Float32Array(HOP));
    for (let i = 0; i < n; i++) {
      const y = this.b0 * (x[i] - 2 * this.x1 + this.x2) - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1;
      this.x1 = x[i];
      this.y2 = this.y1;
      this.y1 = y;
      hp[i] = y;
      eh += y * y;
      ef += x[i] * x[i];
      if (Math.abs(y) > top) top = Math.abs(y);
    }
    eh /= n;
    ef /= n;
    const f = this.frame++;
    const before = this.past.length > 3 ? this.past.slice(0, -2).reduce((s, v) => s + v, 0) / (this.past.length - 2) : 0;
    let found = null;
    const c = this.cand;
    if (c) {
      const age = (f - c.f) * this.ms;
      if (age < PEAK_MS) {
        c.eh = Math.max(c.eh, eh);
        c.ef = Math.max(c.ef, ef);
        c.sh += eh;
        c.sf += ef;
      } else if (age >= CHECK_FROM && age < CHECK_TO) {
        c.th += eh;
        c.tf += ef;
        c.n++;
      } else if (age >= CHECK_TO) {
        const faded = c.th / c.n < c.eh * 0.13 && c.tf / c.n < c.ef * 0.28;
        if (faded && c.sh > c.sf * BRIGHT) {
          found = { t: c.t, p: Math.sqrt(c.eh) };
          this.restUntil = c.f + GAP_MS / this.ms;
        } else this.restUntil = f; // konuşma: hemen yeniden dinle
        this.cand = null;
      }
    } else if (f >= this.restUntil && eh > MIN_LEVEL ** 2 && eh > before * RISE) {
      let i = 0;
      while (Math.abs(hp[i]) < top * 0.3) i++; // blok içindeki tam başlangıç
      this.cand = { f, t: (f * HOP + i) / this.sr, eh, ef, sh: eh, sf: ef, th: 0, tf: 0, n: 0 };
    }
    this.past.push(eh);
    if (this.past.length * this.ms > 40) this.past.shift();
    return found;
  }
}

if (typeof registerProcessor !== 'undefined') {
  registerProcessor(
    'clap',
    class extends AudioWorkletProcessor {
      process([input]) {
        const x = input[0];
        if (!x) return true;
        this.det ??= new ClapDetector(sampleRate);
        const at = currentTime - (this.det.frame * HOP) / sampleRate;
        const hit = this.det.push(x);
        if (hit) this.port.postMessage({ t: (hit.t + at) * 1000, p: hit.p });
        return true;
      }
    },
  );
}
