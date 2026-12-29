// Bilgisayar klavyesiyle çalma. Tuşlar harfe göre değil yerine göre: Q ya da F klavye fark etmez.
//   W E   T Y U   O P        siyah tuşlar
//  A S D F G H J K L Ş İ     beyaz tuşlar (A = Do)
//  Shift basılı: notalar sürer (fareyle tek tek basıp akor kurmak için)
//  Z / X: kalın / ince seslere geç

const CODES = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon', 'Quote'];
const MIN_MS = 220;

export class Keyboard {
  constructor(piano) {
    this.piano = piano;
    this.base = 60;
    this.down = new Map(); // tuş -> {midi, t}
    this.names = CODES.map((c) => ({ Semicolon: 'Ş', Quote: 'İ' })[c] || c.slice(3));
    navigator.keyboard?.getLayoutMap?.().then((map) => {
      this.names = CODES.map((c, i) => map.get(c)?.toLocaleUpperCase('tr') || this.names[i]);
      this.hints();
    }, () => {});
    addEventListener('keydown', (e) => {
      if (e.key === 'Shift') return piano.sustain(true);
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing) return;
      if (e.code === 'KeyZ' || e.code === 'KeyX') return this.move(e.code === 'KeyZ' ? -12 : 12);
      const i = CODES.indexOf(e.code);
      if (i < 0 || this.down.has(e.code)) return;
      e.preventDefault();
      const midi = this.base + i;
      this.down.set(e.code, { midi, t: performance.now() });
      piano.press(midi);
    });
    addEventListener('keyup', (e) => (e.key === 'Shift' ? piano.sustain(false) : this.release(e.code)));
    // Pencere değişince keyup gelmez; nota takılı kalmasın
    addEventListener('blur', () => {
      piano.sustain(false);
      [...this.down.keys()].forEach((c) => this.release(c));
    });
    this.hints();
  }
  release(code) {
    const k = this.down.get(code);
    if (!k) return;
    this.down.delete(code);
    this.piano.lift(k.midi, k.t, MIN_MS);
  }
  move(n) {
    this.base = Math.max(36, Math.min(84, this.base + n));
    this.piano.show(this.base);
    this.hints();
  }
  hints() {
    this.piano.setHints(new Map(CODES.map((_, i) => [this.base + i, this.names[i]])));
  }
}
