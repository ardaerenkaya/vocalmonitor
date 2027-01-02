// Nota adları ve söylenen sesin hedefe göre durumu. DOM'dan bağımsız.

const SOLFEGE = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];

/** Bu kadar sent sapma "tam tonda" sayılır. */
export const TOLERANCE = 40;

export const isBlack = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
export const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
export const noteName = (m) => SOLFEGE[((Math.round(m) % 12) + 12) % 12];

/** Hedefe göre sapma (sent). Oktav önemsizdir: nota hangi oktavdan söylenirse söylensin aynı sayılır. */
export function deviation(midi, target) {
  const raw = midi - target;
  return (raw - 12 * Math.round(raw / 12)) * 100;
}

/** Öğrenciye söylenecek söz: [durum, ne yapmalı] */
export function advice(cents) {
  const a = Math.abs(cents);
  if (a <= TOLERANCE) return ['Tam tonda', 'Böyle tut'];
  const low = cents < 0;
  const verb = low ? 'yükselt' : 'alçalt';
  if (a < 80) return [low ? 'Biraz pes' : 'Biraz tiz', `Sesini biraz ${verb}`];
  if (a < 250) return [low ? 'Pes' : 'Tiz', `Sesini ${verb}`];
  return [low ? 'Çok pes' : 'Çok tiz', `Sesini iyice ${verb}`];
}

/** Yarım ses sayısından okunur aralık: 17 -> "1,5 oktav" */
export const octaves = (semis) => `${String(Math.round(semis / 6) / 2).replace('.', ',')} oktav`;

/** Listener hedefi: belli bir nota yok, en yakın nota esas */
export const FREE = 'free';
const WINDOW_MS = 200;
const KEEP_MS = 250;
const SPREAD = 1.3; // yarım ses

/**
 * Tutulan notayı konuşmadan ayırır: konuşmada perde sürekli kayar, şarkıda bir yerde durur.
 * Yalnızca en az 200 ms aynı yerde duran ses "söyleniyor" sayılır.
 */
export class Listener {
  constructor() {
    this.patience = 0; // ağ dalgalanması için ek hoşgörü (ms)
    this.reset(null);
  }
  reset(target) {
    this.target = target;
    this.near = null; // serbestte üzerinde durulan nota
    this.win = [];
    this.live = null; // {t, cents}
    this.last = null; // son denemenin ortalaması
    this.sum = 0;
    this.n = 0;
  }
  add(t, midi) {
    const w = this.win;
    if (w.length && t - w[w.length - 1].t > 90) w.length = 0;
    w.push({ t, midi });
    while (w[0].t < t - WINDOW_MS) w.shift();
    if (t - w[0].t < WINDOW_MS - 25) return;
    const s = w.map((p) => p.midi).sort((a, b) => a - b);
    const cut = Math.floor(s.length * 0.1); // tek tük hatalı ölçümü sayma
    if (s[s.length - 1 - cut] - s[cut] > SPREAD) return;
    const core = s.slice(cut, s.length - cut);
    const midiNow = core.reduce((a, b) => a + b, 0) / core.length;
    if (this.target === null) return;
    // İki notanın ortasında ad gidip gelmesin: komşuya belirgin geçince değişir
    if (this.target === FREE && (this.near === null || Math.abs(midiNow - this.near) > 0.6)) this.near = Math.round(midiNow);
    const cents = this.target === FREE ? (midiNow - this.near) * 100 : deviation(midiNow, this.target);
    if (!this.live || t - this.live.t > KEEP_MS + this.patience) this.sum = this.n = 0;
    this.live = { t, cents, midi: midiNow, near: this.near };
    this.sum += cents;
    this.n++;
    if (this.n > 12) this.last = { cents: this.sum / this.n };
  }
  /** Araya nota ya da öğretmen girdi: yarım kalan ses sayılmasın, son deneme bilgisi kalsın. */
  cut() {
    this.win = [];
    this.live = null;
  }
  /** {mode: 'live'|'last'|'idle', cents, midi} */
  read(now) {
    if (this.live && now - this.live.t <= KEEP_MS + this.patience) return { mode: 'live', ...this.live };
    return this.last ? { mode: 'last', ...this.last } : { mode: 'idle' };
  }
}

const HOLD_MS = 350;
/** Ses aralığı: yalnızca tutulabilen sesler sayılır; kayarken geçilenler ve tek tük hatalar sayılmaz. */
export class RangeMeter {
  constructor(range) {
    this.lo = range?.lo ?? null;
    this.hi = range?.hi ?? null;
    this.win = [];
  }
  /** Aralık genişlediyse true */
  add(t, midi) {
    const w = this.win;
    if (w.length && t - w.at(-1).t > 60) w.length = 0;
    w.push({ t, midi });
    while (w[0].t < t - HOLD_MS) w.shift();
    if (t - w[0].t < HOLD_MS - 25) return false;
    const s = w.map((p) => p.midi).sort((a, b) => a - b);
    const cut = Math.floor(s.length * 0.08);
    if (s[s.length - 1 - cut] - s[cut] > 1.1) return false;
    const m = Math.round(s[s.length >> 1]);
    if (this.lo !== null && m >= this.lo && m <= this.hi) return false;
    this.lo = Math.min(m, this.lo ?? m);
    this.hi = Math.max(m, this.hi ?? m);
    return true;
  }
}
