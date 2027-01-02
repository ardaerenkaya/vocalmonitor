// Ritim sorusu: öğretmenin alkış kalıbı ile öğrencinin alkışını karşılaştırır. DOM'dan bağımsız; zamanlar ms.

export const MAX_BEATS = 24;
const PACE = [0.72, 1.4]; // kabul edilen hız oranı aralığı
const limit = (v, a, b) => Math.max(a, Math.min(b, v));
const gaps = (t) => t.slice(1).map((x, i) => x - t[i]);
/** Bir aralıkta hoş görülen sapma: eşit sekizlikle noktalı ritim ayrılır, acemi eli affedilir. */
const slack = (gap) => limit(gap * 0.24, 55, 140);

/** Ötekilerin yanında çok cılız kalan tıkırtıları atar, zamanları ilk alkışa göre verir. */
export function clean(claps) {
  const mid = claps.map((c) => c.p).sort((a, b) => a - b)[claps.length >> 1] || 0;
  const t = claps.filter((c) => c.p >= mid * 0.16).map((c) => c.t);
  return t.map((x) => Math.round(x - t[0]));
}

/**
 * {ok, why, at, n, scale, good[]}  why: few | many | early | late | fast | slow
 * Önce hız farkı ayıklanır (kalıp biraz yavaş ya da hızlı çalınabilir), sonra aralıklar tek tek ölçülür.
 */
export function judge(beats, claps) {
  const off = claps.length - beats.length;
  if (off) return { ok: false, why: off < 0 ? 'few' : 'many', n: Math.abs(off), scale: 1, good: [] };
  const want = gaps(beats);
  const got = gaps(claps);
  const at = (scale) => want.map((w, i) => (got[i] - w * scale) / slack(w * scale));
  const fits = (err) => err.every((e) => Math.abs(e) <= 1);
  const pace = middle(want.map((w, i) => ({ v: got[i] / w, w })));
  if (pace < PACE[0] || pace > PACE[1]) {
    if (fits(at(pace))) return { ok: false, why: pace < 1 ? 'fast' : 'slow', scale: 1, good: [] };
  }
  const scale = limit(pace, ...PACE);
  const err = at(scale);
  if (fits(err)) return { ok: true, scale, good: claps.map(() => true) };
  const i = err.findIndex((e) => Math.abs(e) > 1);
  return { ok: false, why: err[i] < 0 ? 'early' : 'late', at: i + 2, scale, good: [true, ...err.map((e, k) => Math.abs(e) <= 1 || Math.abs(claps[k + 1] - beats[k + 1] * scale) <= slack(want[k] * scale) / 2)] };
}
/** Süreyle ağırlıklı ortanca: tek yanlış alkış ölçülen hızı kaydırmaz. */
function middle(list) {
  list.sort((a, b) => a.v - b.v);
  const half = list.reduce((s, x) => s + x.w, 0) / 2;
  let sum = 0;
  for (const [i, x] of list.entries()) {
    sum += x.w;
    if (Math.abs(sum - half) < 1) return (x.v + list[i + 1].v) / 2;
    if (sum > half) return x.v;
  }
}

export function rhythmAdvice(r) {
  const some = r.n === 1 ? 'Bir' : r.n;
  return {
    few: `${some} alkış eksik`,
    many: `${some} alkış fazla`,
    early: `${r.at}. alkış erken geldi`,
    late: `${r.at}. alkış geç geldi`,
    fast: 'Ritim doğru ama hızlı. Biraz yavaşla',
    slow: 'Ritim doğru ama yavaş. Biraz hızlan',
  }[r.why];
}

/** Ders kodu iki soru türünü aynı biçimde taşısın diye Question ile aynı arayüz */
export class Rhythm {
  constructor(beats) {
    this.beats = beats;
    this.notes = [];
    this.i = this.done = 0;
    this.held = this.complete = false;
    this.claps = []; // {t, p}
    this.shown = []; // ekrana ve öğretmene giden zamanlar
    this.ended = true;
    this.result = null;
  }
  get open() {
    return !this.complete;
  }
  /** Yeni deneme ilk alkışla başlar. */
  clap(t, p) {
    if (this.complete) return;
    if (this.ended) {
      this.claps = [];
      this.result = null;
      this.ended = false;
    }
    if (this.claps.length < MAX_BEATS * 2) this.claps.push({ t, p });
    this.shown = clean(this.claps);
  }
  /** Öğrenci durdu mu? Durduysa denemeyi değerlendirip true döner. */
  tick(now) {
    if (this.ended) return false;
    const g = gaps(this.beats).sort((a, b) => a - b);
    const wait = this.shown.length >= this.beats.length ? limit(g[g.length >> 1] * 1.2, 450, 900) : limit(g.at(-1) * 1.6 + 400, 1200, 4000);
    if (now - this.claps.at(-1).t < wait) return false;
    this.finish(this.shown);
    return true;
  }
  finish(shown) {
    this.shown = shown;
    this.ended = true;
    this.result = judge(this.beats, shown);
    this.complete ||= this.result.ok;
  }
  /** Öğretmen ekranı: öğrenciden gelen zamanlar. Aynı hesap, aynı sonuç. */
  follow(shown, end) {
    if (this.complete) return;
    if (end) return this.finish(shown);
    this.shown = shown;
    this.result = null;
    this.ended = false;
  }
  add() {
    return false;
  }
  cut() {}
  early() {
    return false;
  }
  pack() {
    return [0, 0, this.complete ? 1 : 0];
  }
  unpack([, , complete]) {
    if (!!complete === this.complete) return false;
    this.complete = !!complete;
    if (complete && !this.result?.ok) this.result = { ok: true, scale: 1, good: [] };
    return true;
  }
}

/** Öğretmenin alkışından kalıp çıkarır: uzun bir sessizlik gelince kalıp biter. */
export class Recorder {
  constructor() {
    this.claps = [];
  }
  clap(t, p) {
    if (this.claps.length < MAX_BEATS) this.claps.push({ t, p });
  }
  get beats() {
    return clean(this.claps);
  }
  ended(now) {
    if (this.claps.length < 2) return false;
    const g = gaps(this.claps.map((c) => c.t));
    return now - this.claps.at(-1).t > limit(Math.max(...g) * 2, 1700, 3500);
  }
}

// Vuruş birimi dörtlük: her hücre bir ya da iki vuruşu doldurur
const CELLS = [[1], [1], [0.5, 0.5], [0.5, 0.5], [0.75, 0.25], [0.25, 0.25, 0.5], [0.5, 0.25, 0.25], [0.5, 1, 0.5], [2]];
/** Tek başına çalışma için kalıp. level 0: dörtlük ve sekizlik; 1: hepsi */
export function randomRhythm(level, random = Math.random) {
  const beat = 600;
  const cells = level ? CELLS : CELLS.slice(0, 4);
  const t = [0];
  let filled = 0;
  while (filled < 4) {
    const fit = cells.filter((c) => filled + c.reduce((a, b) => a + b) <= 4);
    for (const d of fit[Math.floor(random() * fit.length)]) {
      filled += d;
      t.push(t.at(-1) + d * beat);
    }
  }
  // Son süre ölçünün sonunu gösterir; yerine kapanış vuruşu kalır
  return t;
}
