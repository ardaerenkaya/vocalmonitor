// Perde / zaman grafiği. Her yarım ses bir şerit; hedef şeridin içindeki yeşil bant kabul aralığı.
// Zaman yalnızca söylerken (ve nota çalınınca) akar: susunca son deneme ekranda kalır.

import { amount, deviation, isBlack, noteName, sideName } from './music.js';

const GAP_MS = 90; // bundan uzun boşlukta çizgi kopar
const PHRASE_GAP_MS = 280; // bundan uzun boşluk yeni deneme sayılır
const MIN_PHRASE_MS = 300;

const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

export class Graph {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.phrases = []; // {note, pts: [{v, y, cents}]}
    this.targets = []; // {v, notes, note}  note: akorda sırası gelen ses
    this.v = 0; // grafiğin kendi saati (ms)
    this.last = 0;
    this.until = 0; // saat bu ana kadar akar
    this.center = 64;
    this.half = 3.2;
    this.tol = 20;
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.colors());
    this.colors();
  }
  colors() {
    const s = getComputedStyle(document.documentElement);
    this.col = {};
    for (const k of ['panel', 'bg', 'ink', 'muted', 'line', 'flat', 'good', 'sharp']) this.col[k] = s.getPropertyValue('--' + k).trim();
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
  advance(now) {
    this.v += Math.max(0, Math.min(now, this.until) - this.last);
    this.last = Math.max(this.last, now);
  }
  get target() {
    return this.targets.at(-1)?.note ?? null;
  }
  add(t, midi) {
    const now = performance.now();
    this.advance(now);
    this.until = now + 450;
    const note = this.target;
    const d = note == null ? null : deviation(midi, note);
    let ph = this.phrases.at(-1);
    const end = ph?.pts.at(-1).v ?? -Infinity;
    const v = Math.max(end, this.v - Math.max(0, now - t));
    if (!ph || ph.note !== note || v - end > PHRASE_GAP_MS) this.phrases.push((ph = { note, pts: [] }));
    ph.pts.push({ v, y: d ? note + d.cents / 100 : midi, cents: d ? d.cents : null });
  }
  setTarget(now, notes, i) {
    this.advance(now);
    this.until = Math.max(this.until, now + 350);
    this.targets.push({ v: this.v, notes, note: notes[i] ?? null });
  }
  clear() {
    this.phrases = [];
    this.targets = this.targets.slice(-1);
  }

  draw(now) {
    this.advance(now);
    const { g, w, h, col, v } = this;
    if (!w || !h) return;
    const small = w < 520;
    const span = small ? 5000 : 8000;
    const from = v - span;
    while (this.phrases.length && this.phrases[0].pts.at(-1).v < from) this.phrases.shift();
    while (this.targets.length > 1 && this.targets[1].v < from) this.targets.shift();

    const left = 50;
    const right = w - (small ? 84 : 118); // sağda "ne kadar uzaktayım" oku için yer
    const X = (t) => right - ((v - t) / span) * (right - left);
    const target = this.target;
    const notes = this.targets.at(-1)?.notes ?? [];

    // Görünüm: hedef ortada ve yakın plan; ses uzaktaysa genişler
    const recent = [];
    for (const p of this.phrases) if (p.note === target) for (const q of p.pts) if (q.v > v - 2200) recent.push(q.y);
    let wantC = this.center;
    let wantH = 3.2;
    if (target != null) {
      const width = notes.at(-1) - notes[0];
      // Akorun tamamı görünsün; çok genişse sırası gelen sese odaklan
      wantC = width <= 14 ? (notes[0] + notes.at(-1)) / 2 : target;
      wantH = width <= 14 ? Math.max(3.2, width / 2 + 1.3) : 5;
      for (const y of recent) wantH = Math.max(wantH, Math.abs(y - wantC) + 0.8);
    } else if (recent.length) {
      const lo = Math.min(...recent);
      const hi = Math.max(...recent);
      wantC = (lo + hi) / 2;
      wantH = Math.max(3.2, (hi - lo) / 2 + 1);
    }
    this.center += (wantC - this.center) * 0.18;
    this.half += (Math.min(12, wantH) - this.half) * 0.12;
    const Y = (m) => h / 2 - ((m - this.center) / this.half) * (h / 2);
    const row = h / (2 * this.half);

    // Şeritler
    g.fillStyle = col.panel;
    g.fillRect(0, 0, w, h);
    g.textBaseline = 'middle';
    g.textAlign = 'right';
    for (let m = Math.floor(this.center - this.half); m <= Math.ceil(this.center + this.half); m++) {
      const y = Y(m);
      if (isBlack(m)) {
        g.fillStyle = col.bg;
        g.fillRect(left, y - row / 2, w - left, row);
      }
      g.fillStyle = col.line;
      g.globalAlpha = 0.7;
      g.fillRect(left, Math.round(y - row / 2), w - left, 1);
      g.globalAlpha = 1;
      if (!notes.includes(m) && y > 9 && y < h - 9 && (row > 17 || !isBlack(m)) && notes.every((n) => Math.abs(y - Y(n)) > 17)) {
        g.fillStyle = col.muted;
        g.font = `500 14px ${this.family}`;
        g.fillText(noteName(m), left - 9, y);
      }
    }

    // Hedefler
    this.targets.forEach((s, i) => {
      if (s.note == null) return;
      const x0 = Math.max(left, X(s.v));
      const x1 = i + 1 < this.targets.length ? X(this.targets[i + 1].v) : w;
      if (x1 <= left) return;
      g.fillStyle = col.good;
      for (const n of s.notes) {
        if (n === s.note) continue;
        g.globalAlpha = 0.12;
        const b = Math.max(6, (this.tol / 50) * row);
        g.fillRect(x0, Y(n) - b / 2, x1 - x0, b);
        g.globalAlpha = 0.45;
        g.fillRect(x0, Y(n) - 0.5, x1 - x0, 1);
      }
      const y = Y(s.note);
      const bh = Math.max(6, (this.tol / 50) * row);
      g.fillStyle = col.good;
      g.globalAlpha = 0.1;
      g.fillRect(x0, y - row / 2, x1 - x0, row);
      g.globalAlpha = 0.28;
      g.fillRect(x0, y - bh / 2, x1 - x0, bh);
      g.globalAlpha = 1;
      g.fillRect(x0, y - 1, x1 - x0, 2);
    });
    for (const n of notes) {
      g.fillStyle = n === target ? col.good : col.ink;
      g.font = `${n === target ? '700 18px' : '600 15px'} ${this.family}`;
      g.fillText(noteName(n), left - 9, Y(n));
    }

    // Ses izi
    g.save();
    g.beginPath();
    g.rect(left, 0, w - left, h);
    g.clip();
    for (const ph of this.phrases) this.trace(ph, X, Y);
    g.restore();
    this.phrases.forEach((ph, i) => {
      if (i < this.phrases.length - 1 || v - ph.pts.at(-1).v > PHRASE_GAP_MS) this.tag(ph, X, Y, left);
    });

    // Şu anki yer ve hedefe uzaklık
    const cur = this.phrases.at(-1);
    const tip = cur?.pts.at(-1);
    if (!tip || v - tip.v > PHRASE_GAP_MS || cur.pts.length < 4) return;
    const y = cur.pts.slice(-6).reduce((s, p) => s + p.y, 0) / Math.min(6, cur.pts.length);
    const cents = cur.note == null ? null : (y - cur.note) * 100;
    const c = this.tone(cents);
    const x = X(tip.v);
    if (cents !== null) {
      const ax = right + (small ? 20 : 26);
      const ty = Y(cur.note);
      const ok = Math.abs(cents) <= this.tol;
      g.strokeStyle = g.fillStyle = c;
      g.lineWidth = 3;
      g.lineCap = 'round';
      if (!ok) {
        g.beginPath();
        g.moveTo(ax, Y(y));
        g.lineTo(ax, ty);
        g.stroke();
        if (Math.abs(ty - Y(y)) > 10) {
          const s = ty < Y(y) ? 1 : -1;
          g.beginPath();
          g.moveTo(ax - 7, ty + 8 * s);
          g.lineTo(ax, ty);
          g.lineTo(ax + 7, ty + 8 * s);
          g.stroke();
        }
      } else {
        g.beginPath();
        g.moveTo(ax - 7, ty);
        g.lineTo(ax - 1, ty + 7);
        g.lineTo(ax + 10, ty - 8);
        g.stroke();
      }
    }
    g.fillStyle = col.panel;
    g.beginPath();
    g.arc(x, Y(y), 11, 0, 7);
    g.fill();
    g.fillStyle = c;
    g.beginPath();
    g.arc(x, Y(y), 8, 0, 7);
    g.fill();
  }

  tone(cents) {
    const { col } = this;
    return cents === null ? col.ink : Math.abs(cents) <= this.tol ? col.good : cents < 0 ? col.flat : col.sharp;
  }

  trace({ pts }, X, Y) {
    const { g } = this;
    if (pts.length < 4) return; // tıkırtı, nefes
    // Hafif yumuşatma (yaklaşık 50 ms): vibrato kalır, mikrofon titremesi gider
    const s = pts.map((p, i) => {
      let y = 0;
      let n = 0;
      for (let k = Math.max(0, i - 2); k <= Math.min(pts.length - 1, i + 2); k++) {
        if (Math.abs(pts[k].v - p.v) < GAP_MS && Math.abs(pts[k].y - p.y) < 1.5) {
          y += pts[k].y;
          n++;
        }
      }
      y /= n;
      return { x: X(p.v), y: Y(y), v: p.v, m: y, c: this.tone(p.cents === null ? null : p.cents + (y - p.y) * 100) };
    });
    g.lineCap = g.lineJoin = 'round';
    g.lineWidth = 5;
    let i = 0;
    while (i < s.length) {
      const c = s[i].c;
      let j = i + 1;
      const linked = () => j < s.length && s[j].v - s[j - 1].v < GAP_MS && Math.abs(s[j].m - s[j - 1].m) < 2.5;
      g.strokeStyle = c;
      g.beginPath();
      g.moveTo(s[i].x, s[i].y);
      while (linked()) {
        g.lineTo(s[j].x, s[j].y);
        if (s[j].c !== c) break; // renk değişti: aynı noktadan devam
        j++;
      }
      g.stroke();
      i = j;
    }
  }

  // Biten denemenin altına/üstüne ortalama sonucu
  tag({ note, pts }, X, Y, left) {
    const { g, col } = this;
    if (note == null || pts.at(-1).v - pts[0].v < MIN_PHRASE_MS) return;
    const cents = median(pts.map((p) => p.cents));
    const ok = Math.abs(cents) <= this.tol;
    const text = ok ? 'Tam tonda' : `${amount(cents)} ${sideName(cents)}`;
    g.font = `600 14px ${this.family}`;
    const tw = g.measureText(text).width + 18;
    const x = (X(pts[0].v) + X(pts.at(-1).v)) / 2;
    if (X(pts.at(-1).v) < left + 20) return;
    const cx = Math.min(this.w - tw / 2 - 6, Math.max(left + tw / 2 + 4, x));
    const mid = Y(note + cents / 100);
    const cy = Math.min(this.h - 18, Math.max(18, mid + (cents < 0 ? 34 : -34)));
    g.fillStyle = col.panel;
    g.strokeStyle = this.tone(cents);
    g.lineWidth = 1.5;
    g.beginPath();
    g.roundRect(cx - tw / 2, cy - 13, tw, 26, 8);
    g.fill();
    g.stroke();
    g.fillStyle = this.tone(cents);
    g.textAlign = 'center';
    g.fillText(text, cx, cy + 1);
    g.textAlign = 'right';
  }
}
