// Ortadaki sade görüntü.
//  sing: yeşil çizgi hedef, top öğrencinin sesi. Top çizginin altındaysa pes, üstündeyse tiz.
//  rhythm: alkış kalıbı.
//  wave: konuşanın ses dalgası.   done: doğru işareti.

import { TOLERANCE, noteName } from './music.js';
import { drawRhythm } from './rhythm-view.js';

const TRAIL_MS = 2500;
const BAR_MS = 70;
const BARS = 44;

// Yakın sapmalar büyük, uzak sapmalar sıkışık: 1 yarım ses yolun yarısı, 6 yarım ses kenar
const place = (cents) => {
  const a = Math.min(6, Math.abs(cents) / 100);
  return Math.sign(cents) * (a < 1 ? a * 0.52 : 0.52 + ((a - 1) / 5) * 0.32);
};

export class Stage {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.trail = [];
    this.y = null; // topun yumuşatılmış yeri
    this.waves = { me: [], peer: [] };
    this.doneAt = 0;
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.colors());
    this.colors();
  }
  colors() {
    const s = getComputedStyle(document.documentElement);
    this.col = {};
    for (const k of ['panel', 'ink', 'muted', 'line', 'flat', 'good', 'sharp', 'accent']) this.col[k] = s.getPropertyValue('--' + k).trim();
    this.family = getComputedStyle(document.body).fontFamily;
  }
  resize() {
    const r = this.c.getBoundingClientRect();
    const d = Math.min(3, devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.c.width = Math.round(r.width * d);
    this.c.height = Math.round(r.height * d);
    this.g.setTransform(d, 0, 0, d, 0, 0);
  }
  clear() {
    this.trail = [];
    this.y = null;
  }
  level(who, now, rms) {
    const a = this.waves[who];
    const slot = Math.floor(now / BAR_MS);
    const h = Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-6) + 48) / 36));
    const last = a[a.length - 1];
    if (last && last.slot === slot) last.h = Math.max(last.h, h);
    else a.push({ slot, h });
    if (a.length > BARS + 10) a.shift();
  }

  draw(now, { mode, note, voice, who, rhythm }) {
    const { g, w, h, col } = this;
    if (!w || !h) return;
    g.fillStyle = col.panel;
    g.fillRect(0, 0, w, h);
    if (mode === 'sing') this.sing(now, note, voice);
    else this.clear();
    if (mode === 'wave') this.wave(now, who);
    if (mode === 'rhythm') drawRhythm(g, w, h, col, this.family, rhythm);
    if (mode === 'done') this.done(now);
    else this.doneAt = 0;
  }

  sing(now, note, voice) {
    const { g, w, h, col } = this;
    const mid = h / 2;
    const Y = (c) => mid - place(c) * mid;
    const band = Math.max(20, place(TOLERANCE) * mid);
    g.fillStyle = col.good;
    g.globalAlpha = 0.2;
    g.beginPath();
    g.roundRect(12, mid - band, w - 24, band * 2, Math.min(16, band));
    g.fill();
    g.globalAlpha = 1;
    g.font = `700 ${Math.min(30, Math.max(18, band * 1.1))}px ${this.family}`;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(noteName(note), 26, mid + 1);
    g.font = `500 15px ${this.family}`;
    g.fillStyle = col.muted;
    g.fillText('tiz', 26, 22);
    g.fillText('pes', 26, h - 20);

    const live = voice.mode === 'live';
    const x = w * (w < 520 ? 0.66 : 0.6);
    if (live) {
      this.y = this.y === null ? voice.cents : this.y + (voice.cents - this.y) * 0.35;
      this.trail.push({ t: now, c: this.y });
    }
    while (this.trail.length && this.trail[0].t < now - TRAIL_MS) this.trail.shift();
    if (voice.mode === 'idle') return;
    if (!live) this.y = voice.cents;
    const color = Math.abs(this.y) <= TOLERANCE ? col.good : this.y < 0 ? col.flat : col.sharp;

    // İz: geriye doğru solan yumuşak çizgi
    g.lineCap = 'butt';
    g.strokeStyle = color;
    g.lineWidth = 6;
    const X = (t) => x - ((now - t) / TRAIL_MS) * (x - 90);
    for (let i = 1; i < this.trail.length; i++) {
      const a = this.trail[i - 1];
      const b = this.trail[i];
      if (b.t - a.t > 150) continue;
      g.globalAlpha = 0.45 * Math.max(0, 1 - (now - b.t) / TRAIL_MS);
      g.beginPath();
      g.moveTo(X(a.t), Y(a.c));
      g.lineTo(X(b.t), Y(b.c));
      g.stroke();
    }
    g.globalAlpha = live ? 1 : 0.4; // sustuysa: en son buradaydın
    const y = Y(this.y);
    const r = 17;
    const edge = this.y < 0 ? mid + band : mid - band;
    if (Math.abs(y - edge) > r + 16 && Math.abs(this.y) > TOLERANCE) {
      const dir = this.y < 0 ? -1 : 1;
      const from = y + dir * (r + 6);
      g.lineWidth = 4;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x, from);
      g.lineTo(x, edge);
      g.moveTo(x - 8, edge - dir * 9);
      g.lineTo(x, edge);
      g.lineTo(x + 8, edge - dir * 9);
      g.stroke();
    }
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fill();
    g.globalAlpha = 1;
  }

  wave(now, who) {
    const { g, w, h, col } = this;
    const slot = Math.floor(now / BAR_MS);
    const n = Math.min(BARS, Math.floor((w - 40) / 9));
    const step = (w - 40) / n;
    const by = new Map(this.waves[who].map((b) => [b.slot, b.h]));
    g.fillStyle = who === 'peer' ? col.accent : col.muted;
    for (let i = 0; i < n; i++) {
      const bh = 5 + (by.get(slot - (n - 1 - i)) || 0) * Math.min(h - 40, 190);
      g.globalAlpha = 0.35 + (0.65 * i) / n;
      g.beginPath();
      g.roundRect(20 + i * step + step * 0.2, h / 2 - bh / 2, step * 0.6, bh, step * 0.3);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  done(now) {
    const { g, w, h, col } = this;
    this.doneAt ||= now;
    const k = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - (1 - Math.min(1, (now - this.doneAt) / 350)) ** 3;
    const r = Math.min(80, h * 0.34, w * 0.3) * (0.7 + 0.3 * k);
    g.save();
    g.translate(w / 2, h / 2);
    g.globalAlpha = k;
    g.fillStyle = col.good;
    g.beginPath();
    g.arc(0, 0, r, 0, 7);
    g.fill();
    g.strokeStyle = col.panel;
    g.lineWidth = r * 0.17;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(-r * 0.42, r * 0.02);
    g.lineTo(-r * 0.1, r * 0.34);
    g.lineTo(r * 0.45, -r * 0.32);
    g.stroke();
    g.restore();
  }
}
