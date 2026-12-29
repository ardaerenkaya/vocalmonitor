// Bir soru: tek nota ya da kalından inceye söylenecek akor. Deneme sınırsızdır; her ses
// tam tonda bir süre tutulunca geçilir, hepsi bitince soru kapanır ve artık ölçülmez.
// Kararı öğrencinin cihazı verir, öğretmene yalnızca sonuç gider; iki ekran ayrışmaz.

import { TOLERANCE, deviation } from './music.js';

const HOLD_MS = 450;
const LEAVE = 0.8; // yarım ses: bundan fazla uzaklaşınca sıradakine geçilir
const PAUSE_MS = 150;

export class Question {
  constructor(notes) {
    this.notes = notes;
    this.i = 0; // sırası gelen ses
    this.held = false; // sırası gelen ses tutturuldu, hâlâ söyleniyor
    this.complete = false;
    this.win = [];
    this.lastT = -Infinity;
  }
  get open() {
    return this.notes.length > 0 && !this.complete;
  }
  get done() {
    return this.complete ? this.notes.length : this.i + (this.held ? 1 : 0);
  }

  /** Sıra ilerlediyse ya da soru bittiyse true döner. */
  add(t, midi) {
    if (!this.open) return false;
    const gap = t - this.lastT;
    this.lastT = t;
    const w = this.win;
    if (gap > PAUSE_MS) w.length = 0;
    w.push({ t, midi });
    while (w[0].t < t - HOLD_MS) w.shift();

    if (this.held) {
      const moved = w.length >= 4 && w.slice(-4).every((p) => Math.abs(p.midi - this.anchor) > LEAVE);
      if (gap <= PAUSE_MS && !moved) return false;
      this.held = false;
      this.win = w.slice(-1);
      this.i++;
      return true;
    }
    const m = this.steady();
    if (m === null || Math.abs(deviation(m, this.notes[this.i])) > TOLERANCE) return false;
    this.anchor = m;
    if (this.i === this.notes.length - 1) this.complete = true;
    else this.held = true;
    return true;
  }
  /** Araya nota ya da öğretmen girdi; o ana kadar tutulan ses sayılmaz. */
  cut() {
    this.win = [];
  }
  /** Ses yeterince uzun ve düzgün tutulduysa ortalama perdesi, yoksa null */
  steady() {
    const w = this.win;
    if (w[w.length - 1].t - w[0].t < HOLD_MS - 30) return null;
    const mid = w.map((p) => p.midi).sort((a, b) => a - b)[w.length >> 1];
    const near = w.filter((p) => Math.abs(p.midi - mid) <= 0.9);
    // Ortalama: vibratonun tepesi ya da çukuru sonucu kaydırmasın
    return near.length < w.length * 0.8 ? null : near.reduce((s, p) => s + p.midi, 0) / near.length;
  }
  /** Sırası gelmeden sonraki seslerden birini mi söylüyor? */
  early(midi) {
    if (this.held || Math.abs(deviation(midi, this.notes[this.i])) < 100) return false;
    return this.notes.some((n, j) => j > this.i && Math.abs(deviation(midi, n)) < 50);
  }

  // --- öğretmene taşıma
  pack() {
    return [this.i, this.held ? 1 : 0, this.complete ? 1 : 0];
  }
  unpack([i, held, complete]) {
    const changed = String(this.pack()) !== String([i, held, complete]);
    Object.assign(this, { i, held: !!held, complete: !!complete });
    return changed;
  }
}

const SILENT = 0.008;
/** Mikrofon düzeyinden "konuşuyor mu"; oda gürültüsüne kendini ayarlar. */
export class Talk {
  constructor() {
    this.floor = 0.004;
    this.until = 0;
    this.since = 0;
  }
  push(now, level) {
    this.floor = level < this.floor ? level : Math.min(0.015, this.floor * 1.004);
    if (level > Math.max(SILENT, this.floor * 3)) {
      if (now > this.until) this.since = now;
      this.until = now + 700;
    }
    // Tek bir tıkırtı konuşma sayılmasın
    return now < this.until && this.until - 700 - this.since > 100;
  }
}

const ECHO_MS = 150;
const BREATH_MS = 80;
const TAIL_MS = 600;
/**
 * Cihazdan çıkan sesin (nota, öğretmen) mikrofona dönüp cevap sayılmasını önler. O ses sürerken
 * kapalıdır; bittikten sonra da hemen açılmaz: önce kısa bir sessizlik ya da kuyruğun sönmesi beklenir.
 */
export class Gate {
  constructor() {
    this.blockedAt = -Infinity;
    this.open = true;
    this.quiet = null;
  }
  /** loud: cihazdan ses çıkıyor; voiced: mikrofonda perdeli ses var. Ölçülebilirse true. */
  push(now, loud, voiced) {
    if (loud) {
      this.blockedAt = now;
      this.open = false;
      this.quiet = null;
    } else if (!this.open && now - this.blockedAt >= ECHO_MS) {
      this.quiet = voiced ? null : (this.quiet ?? now);
      this.open = (this.quiet !== null && now - this.quiet >= BREATH_MS) || now - this.blockedAt >= TAIL_MS;
    }
    return this.open;
  }
}
