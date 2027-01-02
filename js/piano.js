import { isBlack, noteName } from './music.js';

const TAP_MIN_MS = 900; // ekrandan kısa dokunuşta bile nota duyulacak kadar sürsün

/** Ekran piyanosu. onDown(midi) / onUp(midi) */
export class Piano {
  constructor(el, { onDown, onUp, onLift }, unit = 38) {
    Object.assign(this, { el, onDown, onUp, onLift, unit }); // unit: beyaz tuşun en dar hâli (px)
    this.start = 48;
    this.target = [];
    this.sustained = null; // Shift basılıyken bırakılan notalar
    this.keys = new Map();
    this.touch = new Map(); // pointerId -> {midi, t}
    this.pending = new Map(); // midi -> bırakma zamanlayıcısı
    const release = (e) => {
      const p = this.touch.get(e.pointerId);
      if (!p) return;
      this.touch.delete(e.pointerId);
      this.lift(p.midi, p.t);
    };
    el.addEventListener('pointerdown', (e) => {
      const k = e.target.closest('.key');
      if (!k || e.button > 0) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch {}
      const midi = +k.dataset.midi;
      this.touch.set(e.pointerId, { midi, t: performance.now() });
      this.press(midi);
    });
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('keydown', (e) => {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat || !e.target.dataset.midi) return;
      e.preventDefault();
      const midi = +e.target.dataset.midi;
      this.press(midi);
      this.lift(midi, performance.now());
    });
    new ResizeObserver(() => this.build()).observe(el);
  }
  press(midi) {
    clearTimeout(this.pending.get(midi));
    this.pending.delete(midi);
    this.sustained?.delete(midi);
    this.onDown(midi);
  }
  lift(midi, since, min = TAP_MIN_MS) {
    if (this.sustained) return void this.sustained.add(midi);
    this.onLift(midi);
    const wait = min - (performance.now() - since);
    clearTimeout(this.pending.get(midi));
    this.pending.set(midi, setTimeout(() => {
      this.pending.delete(midi);
      this.onUp(midi);
    }, Math.max(0, wait)));
  }
  /** Açıkken notalar sürer; fareyle tek tek basarak akor kurmayı sağlar. */
  sustain(on) {
    if (on) return void (this.sustained ??= new Set());
    const notes = this.sustained;
    this.sustained = null;
    notes?.forEach((m) => this.lift(m, 0));
  }
  build(force) {
    const w = this.el.clientWidth;
    if (!w) return;
    const octaves = Math.max(1, Math.min(4, Math.floor(w / (7 * this.unit))));
    if (!force && octaves === this.octaves) return;
    if (!this.octaves && octaves === 1) this.start = 60;
    this.octaves = octaves;
    this.start = Math.max(24, Math.min(this.start, 96 - 12 * octaves));
    this.end = this.start + 12 * octaves;
    const whites = 7 * octaves + 1;
    this.keys.clear();
    this.el.textContent = '';
    let i = 0;
    for (let m = this.start; m <= this.end; m++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.midi = m;
      b.setAttribute('aria-label', noteName(m));
      const u = 100 / whites;
      if (isBlack(m)) {
        b.className = 'key black';
        b.style.left = `${(i - 0.31) * u}%`;
        b.style.width = `${0.62 * u}%`;
      } else {
        b.className = 'key';
        b.style.left = `${i * u}%`;
        b.style.width = `${u}%`;
        b.textContent = noteName(m);
        i++;
      }
      this.keys.set(m, b);
      this.el.append(b);
    }
    this.setTarget(this.target);
    this.setHints(this.hints);
  }
  /** Notanın (ara değerler dahil) piyanodaki yatay yeri, 0-1 */
  center(midi) {
    const at = (m) => {
      let whites = Math.floor(m / 12) * 7 - Math.floor(this.start / 12) * 7;
      for (let k = 0; k < ((m % 12) + 12) % 12; k++) if (!isBlack(k)) whites++;
      return (whites + (isBlack(m) ? 0 : 0.5)) / (7 * this.octaves + 1);
    };
    const low = Math.floor(midi);
    return at(low) + (at(low + 1) - at(low)) * (midi - low);
  }
  /** Bilgisayar klavyesindeki karşılıkları tuşların üstüne yazar: Map(midi -> harf) */
  setHints(hints) {
    this.hints = hints;
    if (hints) for (const [m, k] of this.keys) k.dataset.hint = hints.get(m) || '';
  }
  shift(n) {
    this.start = Math.max(24, Math.min(this.start + 12 * n, 96 - 12 * this.octaves));
    this.build(true);
  }
  show(midi) {
    if (midi >= this.start && midi <= this.end) return;
    this.start = Math.floor(midi / 12) * 12 - (midi < this.start ? 0 : 12 * (this.octaves - 1));
    this.build(true);
  }
  setTarget(notes) {
    for (const m of this.target) this.keys.get(m)?.classList.remove('target');
    this.target = notes;
    for (const m of notes) this.keys.get(m)?.classList.add('target');
  }
  mark(midi, down) {
    this.keys.get(midi)?.classList.toggle('down', down);
  }
}
