// Çalışma ekranının grafiği: piyanonun üstünde yükselen ses izi. Her sütun altındaki tuşun notasıdır;
// iz sütunun ortasındaysa ses tam tondadır, solundaysa pes, sağındaysa tiz.

import { deviation, isBlack } from './music.js';
import { Stage } from './stage.js';

const SPAN_MS = 6000;
const SMOOTH = 0.35;

export class Roll extends Stage {
  constructor(canvas, piano) {
    super(canvas);
    this.piano = piano;
    this.points = []; // {t, midi, side}
  }
  add(t, midi, side) {
    const p = this.points.at(-1);
    const joined = p && t - p.t < 90 && Math.abs(midi - p.midi) < 2;
    this.points.push({ t, midi: joined ? p.midi + (midi - p.midi) * SMOOTH : midi, side, joined });
  }
  /** Tuşların yerleri grafiğe göre (px) */
  measure() {
    const a = this.c.getBoundingClientRect();
    const b = this.piano.el.getBoundingClientRect();
    return (midi) => b.left - a.left + this.piano.center(midi) * b.width;
  }
  drawRoll(now, { target, range, live }) {
    const { g, w, h, col, piano } = this;
    if (!w || !h || !piano.end) return;
    const X = this.measure();
    g.fillStyle = col.panel;
    g.fillRect(0, 0, w, h);
    const colors = { '-1': col.flat, 0: col.good, 1: col.sharp };
    const left = (m) => (X(m - 1) + X(m)) / 2;
    const right = (m) => (X(m) + X(m + 1)) / 2;
    for (let m = piano.start; m <= piano.end; m++) {
      const hit = target !== null && Math.abs(deviation(m, target)) < 1;
      if (hit || isBlack(m)) {
        g.globalAlpha = hit ? 0.28 : 0.35;
        g.fillStyle = hit ? col.good : col.line;
        g.fillRect(left(m), 0, right(m) - left(m), h);
      }
      g.globalAlpha = m % 12 === 0 ? 1 : 0.45;
      g.fillStyle = col.line;
      g.fillRect(left(m), 0, m % 12 === 0 ? 2 : 1, h);
    }
    if (range) {
      // Aralığın dışı soluk
      g.globalAlpha = 0.65;
      g.fillStyle = col.line;
      const a = Math.max(0, Math.min(w, left(range.lo)));
      const b = Math.max(0, Math.min(w, right(range.hi)));
      g.fillRect(0, 0, a, h);
      g.fillRect(b, 0, w - b, h);
    }
    const base = h - 16;
    const Y = (t) => base - ((now - t) / SPAN_MS) * base;
    while (this.points.length && this.points[0].t < now - SPAN_MS) this.points.shift();
    g.lineCap = 'round';
    g.lineWidth = 5;
    for (let i = 1; i < this.points.length; i++) {
      const b = this.points[i];
      if (!b.joined) continue;
      const a = this.points[i - 1];
      g.strokeStyle = colors[b.side] || col.muted;
      g.globalAlpha = 0.25 + 0.75 * Math.max(0, 1 - (now - b.t) / SPAN_MS);
      g.beginPath();
      g.moveTo(X(a.midi), Y(a.t));
      g.lineTo(X(b.midi), Y(b.t));
      g.stroke();
    }
    g.globalAlpha = 1;
    const p = this.points.at(-1);
    if (live && p && now - p.t < 200) {
      g.fillStyle = colors[p.side] || col.accent;
      g.beginPath();
      g.arc(Math.max(12, Math.min(w - 12, X(p.midi))), base, 12, 0, 7);
      g.fill();
    }
  }
}
