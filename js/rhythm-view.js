// Ritmin çizimi: üstte kalıp, altta alkışlanan. Derste de tek başına çalışırken de aynı.

/**
 * s: { beats, claps, result, live (kayıt sürüyor), at: kalıp çalınıyorsa geçen süre (ms) ya da null,
 *      top, bottom: satır adları }
 */
export function drawRhythm(g, w, h, col, family, { beats, claps = [], result, at = null, top, bottom, live }) {
  const scale = result?.scale || 1;
  const mine = claps.map((t) => t / scale);
  const span = live ? Math.max(2400, (beats.at(-1) || 0) + 600) : Math.max(600, beats.at(-1) || 0, mine.at(-1) || 0);
  const left = 34;
  const X = (t) => left + (t / span) * (w - left * 2);
  const one = live;
  const y1 = one ? h * 0.55 : h * 0.34;
  const y2 = h * 0.74;
  const near = Math.min(...beats.slice(1).map((t, i) => X(t) - X(beats[i])), 60);
  const r = Math.max(5, Math.min(h * 0.09, 17, near * 0.42));
  const row = (y, label) => {
    g.strokeStyle = col.line;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(16, y);
    g.lineTo(w - 16, y);
    g.stroke();
    g.fillStyle = col.muted;
    g.font = `500 15px ${family}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(label, 16, y - r - 16);
  };
  const dot = (x, y, color, size = r) => {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, size, 0, 7);
    g.fill();
  };
  row(y1, top);
  for (const t of beats) {
    const age = at === null ? -1 : at - t;
    dot(X(t), y1, live ? col.sharp : col.accent, age >= 0 && age < 160 ? r * 1.45 : r);
  }
  if (one) return;
  row(y2, bottom);
  // Hedef yerler: boş halka. Alkış halkanın içine düşerse yerindedir.
  g.strokeStyle = col.muted;
  g.globalAlpha = 0.55;
  for (const t of beats) {
    g.beginPath();
    g.arc(X(t), y2, r + 3, 0, 7);
    g.stroke();
  }
  g.globalAlpha = 1;
  mine.forEach((t, i) => dot(Math.min(w - 8, X(t)), y2, result?.ok || result?.good[i] ? col.good : result?.good.length ? col.sharp : col.accent));
}
