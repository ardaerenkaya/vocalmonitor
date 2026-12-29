// Çok sesli çalışma: akorun seslerini kalından inceye sırayla söyletir.
// Kararı öğrencinin cihazı verir, öğretmene yalnızca sonuç gider; iki ekran ayrışmaz.

import { deviation } from './music.js';

const HOLD_MS = 350; // bu kadar tutulan ses "söylendi" sayılır
const NEAR = 60; // sent: tam tonda değil ama belli ki bu sesi söylüyor
const LEAVE = 0.8; // yarım ses: bundan fazla uzaklaşınca sıradakine geçilir
const PAUSE_MS = 150;
const RESTART_MS = 700;

const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

export class Sequence {
  constructor(notes, tol) {
    this.notes = notes;
    this.tol = tol;
    this.restart();
    this.lastT = -Infinity;
  }
  restart() {
    this.i = 0;
    this.results = this.notes.map(() => null); // sent olarak ortalama sapma
    this.held = false; // sıradaki ses tutturuldu, hâlâ söyleniyor
    this.win = [];
    this.near = null;
    this.rested = false;
  }
  get complete() {
    return this.notes.length > 1 && this.results.every((r) => r !== null);
  }

  /** Sıra değiştiyse true döner. */
  add(t, midi) {
    if (this.notes.length < 2) return false;
    const gap = t - this.lastT;
    this.lastT = t;
    if (gap > PAUSE_MS) this.win = [];
    if (gap > RESTART_MS) this.rested = true;
    this.win.push({ t, midi });
    while (this.win[0].t < t - HOLD_MS) this.win.shift();

    if (this.held) {
      const moved = this.win.length >= 4 && this.win.slice(-4).every((p) => Math.abs(p.midi - this.anchor) > LEAVE);
      if (gap <= PAUSE_MS && !moved) {
        if (Math.abs(midi - this.anchor) <= LEAVE) this.samples.push(midi);
        this.results[this.i] = this.cents(median(this.samples), this.i);
        return false;
      }
      this.held = false;
      this.win = this.win.slice(-1);
      this.rested = false;
      if (this.i === this.notes.length - 1) return false;
      this.i++;
      return true;
    }
    if (this.complete) {
      // Bitti; durup yeniden en kalından başlarsa baştan say
      if (!this.rested || this.stable(0, NEAR) === null) return false;
      const win = this.win;
      this.restart();
      this.win = win;
      return true;
    }
    const hit = this.stable(this.i, this.tol);
    if (hit !== null) {
      this.held = true;
      this.anchor = hit;
      this.samples = this.win.map((p) => p.midi);
      this.results[this.i] = this.cents(hit, this.i);
      this.near = null;
      return false;
    }
    const close = this.stable(this.i, NEAR);
    if (close !== null) this.near = this.cents(close, this.i);
    else if (this.near !== null && this.i < this.notes.length - 1 && this.stable(this.i + 1, NEAR) !== null) {
      // Biraz sapmıştı ama sonraki sese geçti: sapmayı yaz, takılıp kalmasın
      this.results[this.i++] = this.near;
      this.near = null;
      return true;
    }
    return false;
  }
  cents(midi, i) {
    return deviation(midi, this.notes[i]).cents;
  }
  /** i. ses yeterince uzun ve düzgün tutulduysa ortalama perdesi, yoksa null */
  stable(i, limit) {
    const w = this.win;
    if (w[w.length - 1].t - w[0].t < HOLD_MS - 30) return null;
    const mid = median(w.map((p) => p.midi));
    const near = w.filter((p) => Math.abs(p.midi - mid) <= 0.9);
    if (near.length < w.length * 0.8) return null;
    // Ortalama: vibratonun tepesi ya da çukuru sonucu kaydırmasın
    const m = near.reduce((s, p) => s + p.midi, 0) / near.length;
    return Math.abs(this.cents(m, i)) <= limit ? m : null;
  }
  /** Sırası gelmeden sonraki seslerden birini mi söylüyor? */
  early(midi) {
    if (this.held || this.complete || Math.abs(this.cents(midi, this.i)) < 100) return false;
    return this.notes.some((_, j) => j > this.i && Math.abs(this.cents(midi, j)) < 50);
  }

  // --- öğretmene taşıma
  pack() {
    return [this.i, this.held ? 1 : 0, ...this.results.map((r) => (r === null ? null : Math.round(r)))];
  }
  unpack([i, held, ...results]) {
    const changed = i !== this.i;
    Object.assign(this, { i, held: !!held, results });
    return changed;
  }
}
