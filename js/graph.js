// Perde / zaman grafiği. Yatay bant hedef notayı, bandın kalınlığı kabul aralığını gösterir.

import { deviation, isBlack, noteName } from './music.js';

const GAP_MS = 90;

export class Graph {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.points = []; // {t, midi}
    this.targets = []; // {t, note|null}
    this.center = 64;
    this.half = 4.5;
    this.tol = 20;
    this.letters = false;
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.colors());
    this.colors();
  }
  colors() {
    const s = getComputedStyle(document.documentElement);
    this.col = {};
    for (const k of ['panel', 'ink', 'muted', 'line', 'flat', 'good', 'sharp']) this.col[k] = s.getPropertyValue('--' + k).trim();
    this.font = `500 13px ${getComputedStyle(document.body).fontFamily}`;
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
  add(t, midi) {
    this.points.push({ t, midi });
  }
  setTarget(t, note) {
    this.targets.push({ t, note });
  }
  clear() {
    this.points = [];
    this.targets = this.targets.slice(-1);
  }

  draw(now) {
    const { g, w, h, col } = this;
    if (!w || !h) return;
    const span = w < 520 ? 6000 : 9000;
    const from = now - span;
    while (this.points.length && this.points[0].t < from - 200) this.points.shift();
    while (this.targets.length > 1 && this.targets[1].t < from) this.targets.shift();

    const left = 52;
    const right = w - 26;
    const X = (t) => right - ((now - t) / span) * (right - left);
    const target = this.targets.at(-1)?.note ?? null;

    // Noktaları, o andaki hedefin oktavına taşıyarak hazırla
    let ti = 0;
    const pts = [];
    for (const p of this.points) {
      while (ti + 1 < this.targets.length && this.targets[ti + 1].t <= p.t) ti++;
      const seg = this.targets[ti];
      const tn = seg && seg.t <= p.t ? seg.note : null;
      if (tn == null) pts.push({ t: p.t, y: p.midi, side: null });
      else {
        const d = deviation(p.midi, tn);
        pts.push({ t: p.t, y: tn + d.cents / 100, side: Math.abs(d.cents) <= this.tol ? 0 : Math.sign(d.cents) });
      }
    }

    // Görünüm: hedef ortada; ses uzaktaysa genişle
    const recent = pts.filter((p) => p.t > now - 2500).map((p) => p.y);
    let wantC = this.center;
    let wantH = 4.5;
    if (target != null) {
      wantC = target;
      for (const y of recent) wantH = Math.max(wantH, Math.abs(y - target) + 1);
    } else if (recent.length) {
      const lo = Math.min(...recent);
      const hi = Math.max(...recent);
      wantC = (lo + hi) / 2;
      wantH = Math.max(5, (hi - lo) / 2 + 1.5);
    }
    this.center += (wantC - this.center) * 0.16;
    this.half += (Math.min(14, wantH) - this.half) * 0.1;
    const Y = (m) => h / 2 - ((m - this.center) / this.half) * (h / 2);

    g.fillStyle = col.panel;
    g.fillRect(0, 0, w, h);
    g.font = this.font;
    g.textBaseline = 'middle';
    g.textAlign = 'right';

    const row = h / (2 * this.half);
    for (let m = Math.floor(this.center - this.half); m <= Math.ceil(this.center + this.half); m++) {
      const y = Y(m);
      g.strokeStyle = col.line;
      g.globalAlpha = isBlack(m) ? 0.45 : 1;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(left, y);
      g.lineTo(w, y);
      g.stroke();
      g.globalAlpha = 1;
      if (y > 9 && y < h - 9 && m !== target && (row > 17 || !isBlack(m)) && (target == null || Math.abs(y - Y(target)) > 15)) {
        g.fillStyle = col.muted;
        g.fillText(noteName(m, this.letters), left - 8, y);
      }
    }

    // Hedef bantları
    this.targets.forEach((s, i) => {
      if (s.note == null) return;
      const x0 = Math.max(left, X(s.t));
      const x1 = i + 1 < this.targets.length ? X(this.targets[i + 1].t) : w;
      if (x1 <= left) return;
      const bh = Math.max(5, (this.tol / 50) * row);
      g.fillStyle = col.good;
      g.globalAlpha = 0.22;
      g.fillRect(x0, Y(s.note) - bh / 2, x1 - x0, bh);
      g.globalAlpha = 1;
      g.fillRect(x0, Y(s.note) - 0.75, x1 - x0, 1.5);
    });
    if (target != null) {
      g.fillStyle = col.good;
      g.font = this.font.replace('500 13px', '700 15px');
      g.fillText(noteName(target, this.letters), left - 8, Y(target));
    }

    // Ses izi
    g.save();
    g.beginPath();
    g.rect(left, 0, w - left, h);
    g.clip();
    g.lineCap = g.lineJoin = 'round';
    g.lineWidth = 4;
    const tone = (s) => (s === null ? col.ink : s < 0 ? col.flat : s > 0 ? col.sharp : col.good);
    let i = 0;
    while (i < pts.length) {
      const side = pts[i].side;
      g.strokeStyle = tone(side);
      g.beginPath();
      g.moveTo(X(pts[i].t), Y(pts[i].y));
      let j = i + 1;
      while (j < pts.length && pts[j].t - pts[j - 1].t < GAP_MS && Math.abs(pts[j].y - pts[j - 1].y) < 3) {
        g.lineTo(X(pts[j].t), Y(pts[j].y));
        if (pts[j].side !== side) break; // renk değişimi: aynı noktadan devam
        j++;
      }
      g.stroke();
      const broke = j < pts.length && pts[j].side !== side && pts[j].t - pts[j - 1].t < GAP_MS && Math.abs(pts[j].y - pts[j - 1].y) < 3;
      i = broke || j > i ? j : i + 1;
    }
    const tip = pts.at(-1);
    if (tip && now - tip.t < 200) {
      g.fillStyle = tone(tip.side);
      g.beginPath();
      g.arc(X(tip.t), Y(tip.y), 7, 0, 7);
      g.fill();
    }
    g.restore();
  }
}
