// Çalıştır: node test/logic.test.mjs
import assert from 'node:assert/strict';
import { Tracker, deviation, amount, noteName, hzToMidi, verdict } from '../js/music.js';
import { execFileSync } from 'node:child_process';
import { PitchDetector } from '../js/pitch-worklet.js';

assert.equal(noteName(69), 'La'); assert.equal(noteName(60), 'Do');
const c = (m, n) => Math.round(deviation(m, n).cents);
assert.equal(c(69 - 12.3, 69), -30); assert.equal(c(48.2, 72), 20); assert.equal(c(83.9, 48), -10); assert.equal(c(76, 69), -500);
assert.deepEqual([[-30, -1], [70, 1], [-240, -1], [10, 0]].map((a) => verdict(...a)), ['Biraz pes', 'Tiz', 'Çok pes', 'Tam tonda']);
assert.equal(amount(-32.4), '32 sent'); assert.equal(amount(150), '1,5 yarım ses'); assert.equal(amount(99.7), '1 yarım ses');

const T = new Tracker(); T.reset(69);
let t = 0; const sing = (m, ms) => { for (const e = t + ms; t < e; t += 11) T.add(t, m); return T.read(t); };
let r = sing(68.7, 500); assert.equal(r.side, -1); assert.equal(Math.round(r.cents), -30); assert.equal(r.mode, 'live');
r = sing(69.05, 500); assert.equal(r.side, 0);
r = sing(69.4, 400); assert.equal(r.side, 1);
t += 400; r = T.read(t); assert.equal(r.mode, 'last');
T.reset(60); assert.equal(T.read(t).mode, 'idle');

// Piyano kayıtları tam akortlu mu ve hemen mi başlıyor (kendi algılayıcımızla; ffmpeg gerekir)?
let worst = 0;
for (let m = 36; m <= 84; m += 3) {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', new URL(`../piano/${m}.mp3`, import.meta.url).pathname, '-t', '2', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1e8 });
  const x = new Float32Array(b.buffer, b.byteOffset, b.length >> 2), d = new PitchDetector(48000), v = [];
  for (let i = 0; i + 512 < 72000; i += 512) { const h = d.push(x.subarray(i, i + 512)).hz; if (h && i > 9600) v.push((hzToMidi(h) - m) * 100); }
  v.sort((p, q) => p - q); assert.ok(v.length > 60, `nota ${m}`); worst = Math.max(worst, Math.abs(v[v.length >> 1]));
}
assert.ok(worst < 2.5, `akort hatası ${worst}`); console.log(`ok   mantık testleri; piyano kayıtlarının akort hatası ≤ ${worst.toFixed(1)} sent`);
