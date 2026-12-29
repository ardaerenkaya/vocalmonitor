// Nota adları ve "ne kadar saptı" hesabı. DOM'dan bağımsız.

const SOLFEGE = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];

export const isBlack = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
export const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
export const noteName = (m) => SOLFEGE[((Math.round(m) % 12) + 12) % 12];

/** Hedefe göre sapma (sent). Oktav önemsizdir: nota hangi oktavdan söylenirse söylensin aynı sayılır. */
export function deviation(midi, target) {
  const raw = midi - target;
  return { cents: (raw - 12 * Math.round(raw / 12)) * 100 };
}

export const sideName = (cents) => (cents < 0 ? 'pes' : 'tiz');
/** Sapmanın büyüklüğünü söze dök. */
export function verdict(cents, side) {
  if (side === 0) return 'Tam tonda';
  const a = Math.abs(cents);
  const name = cents < 0 ? 'pes' : 'tiz';
  return a < 50 ? `Biraz ${name}` : a < 150 ? name[0].toUpperCase() + name.slice(1) : `Çok ${name}`;
}

export function amount(cents) {
  const a = Math.abs(cents);
  if (Math.round(a) < 100) return `${Math.round(a)} sent`;
  return `${(a / 100).toFixed(1).replace('.', ',').replace(',0', '')} yarım ses`;
}

const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
const SMOOTH_MS = 130;
const SILENCE_MS = 300;
const MIN_ATTEMPT_MS = 300;

/** Perde akışını okunabilir bir sonuca çevirir; iki cihaz da aynı hesabı yapar. */
export class Tracker {
  constructor() {
    this.tol = 20;
    this.patience = SILENCE_MS; // bu kadar süre veri gelmezse ses kesilmiş sayılır
    this.reset(null);
  }
  reset(target) {
    this.target = target;
    this.recent = [];
    this.attempt = [];
    this.last = null;
    this.side = 0;
  }
  /** Akorda sıradaki sese geç */
  retarget(target) {
    this.reset(target);
    this.inTune = false;
  }
  add(t, midi) {
    if (midi == null) return;
    const prev = this.attempt[this.attempt.length - 1];
    if (prev && t - prev.t > SILENCE_MS) this.finish();
    this.recent.push({ t, midi });
    while (this.recent[0].t < t - SMOOTH_MS) this.recent.shift();
    this.attempt.push({ t, midi });
    if (this.attempt.length > 3000) this.attempt.shift();
  }
  finish() {
    const a = this.attempt;
    if (this.target != null && a.length && a[a.length - 1].t - a[0].t >= MIN_ATTEMPT_MS) {
      const midi = median(a.map((p) => p.midi));
      this.last = { midi, ...this.judge(midi, 0) };
    }
    this.attempt = [];
    this.recent = [];
    this.side = 0;
  }
  // slack: sınırda titremeyi önlemek için, tam tondayken çıkış eşiği biraz daha geniş
  judge(midi, slack) {
    if (this.target == null) {
      return { cents: (midi - Math.round(midi)) * 100, side: null };
    }
    const d = deviation(midi, this.target);
    return { ...d, side: Math.abs(d.cents) <= this.tol + slack ? 0 : Math.sign(d.cents) };
  }
  /** {mode: 'live'|'last'|'idle', midi, cents, side}  side: -1 pes, 0 tam, 1 tiz, null hedef yok */
  read(now) {
    const tail = this.recent[this.recent.length - 1];
    if (tail && now - tail.t > this.patience) this.finish();
    if (this.recent.length >= 3) {
      const midi = median(this.recent.map((p) => p.midi));
      const j = this.judge(midi, this.inTune ? 4 : 0);
      this.inTune = j.side === 0;
      return { mode: 'live', midi, ...j };
    }
    this.inTune = false;
    return this.last ? { mode: 'last', ...this.last } : { mode: 'idle' };
  }
}
