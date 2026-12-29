// Çalıştır: node test/logic.test.mjs
import assert from 'node:assert/strict';
import { Tracker, deviation, amount, noteName, hzToMidi } from '../js/music.js';
import { renderTone } from '../js/audio.js';
import { PitchDetector } from '../js/pitch-worklet.js';

assert.equal(noteName(69), 'La4'); assert.equal(noteName(60, true), 'C4');
assert.deepEqual([deviation(69 - 12.3, 69)].map((d) => [Math.round(d.cents), d.oct])[0], [-30, -1]);
assert.equal(deviation(76, 69).oct, 0);
assert.equal(amount(-32.4), '32 sent'); assert.equal(amount(150), '1,5 yarım ses'); assert.equal(amount(99.7), '1 yarım ses');

const T = new Tracker(); T.reset(69);
let t = 0; const sing = (m, ms) => { for (const e = t + ms; t < e; t += 11) T.add(t, m); return T.read(t); };
let r = sing(68.7, 500); assert.equal(r.side, -1); assert.equal(Math.round(r.cents), -30); assert.equal(r.mode, 'live');
r = sing(69.05, 500); assert.equal(r.side, 0);
r = sing(69.4, 400); assert.equal(r.side, 1);
t += 400; r = T.read(t); assert.equal(r.mode, 'last');
T.reset(60); assert.equal(T.read(t).mode, 'idle');

// Üretilen nota sesinin perdesi doğru mu (kendi algılayıcımızla)?
let worst = 0;
for (let m = 40; m <= 84; m += 4) {
  const x = renderTone(48000, m), d = new PitchDetector(48000), v = [];
  for (let i = 0; i + 512 < 48000; i += 512) { const h = d.push(x.subarray(i, i + 512)).hz; if (h) v.push((hzToMidi(h) - m) * 100); }
  v.sort((a, b) => a - b); assert.ok(v.length > 60, `nota ${m}`); worst = Math.max(worst, Math.abs(v[v.length >> 1]));
}
assert.ok(worst < 1); console.log(`ok   mantık testleri; üretilen notaların akort hatası ≤ ${worst.toFixed(2)} sent`);
const s = performance.now(); for (let m = 24; m <= 108; m += 4) renderTone(48000, m); console.log(`     tüm tonların hazırlanması ${Math.round(performance.now() - s)} ms`);
