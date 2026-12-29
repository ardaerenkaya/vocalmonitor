// Çalıştır: node test/logic.test.mjs
import assert from 'node:assert/strict';
import { Listener, advice, deviation, noteName, hzToMidi } from '../js/music.js';
import { Talk } from '../js/sequence.js';
import { execFileSync } from 'node:child_process';
import { PitchDetector } from '../js/pitch-worklet.js';

assert.equal(noteName(69), 'La'); assert.equal(noteName(60), 'Do');
const c = (m, n) => Math.round(deviation(m, n));
assert.equal(c(69 - 12.3, 69), -30); assert.equal(c(48.2, 72), 20); assert.equal(c(83.9, 48), -10); assert.equal(c(76, 69), -500);
assert.deepEqual([-50, 100, -300, 20].map((x) => advice(x)[0]), ['Biraz pes', 'Tiz', 'Çok pes', 'Tam tonda']);

const H = 10.7;
const feed = (L, f, ms, t0 = 0) => { let live = 0, n = 0; for (let t = t0; t < t0 + ms; t += H) { const m = f(t - t0); if (m !== null) L.add(t, m); n++; live += L.read(t).mode === 'live'; } return live / n; };
{ const L = new Listener(); L.reset(69); assert.ok(feed(L, (t) => 68.5 + 0.4 * Math.sin(t * 0.0345), 1500) > 0.8); assert.ok(Math.abs(L.read(1500).cents + 50) < 12); assert.equal(L.read(3000).mode, 'last'); L.reset(60); assert.equal(L.read(3000).mode, 'idle'); }
{ // konuşma: 80-180 ms'lik heceler, her biri 2-5 yarım ses kayıyor, aralarda boşluk
  const L = new Listener(); L.reset(60); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const plan = []; for (let t = 0; t < 20000;) { const d = 80 + 100 * rnd(), a = 48 + 8 * rnd(), g = (rnd() < 0.7 ? -1 : 1) * (2 + 3 * rnd()); plan.push({ t, d, a, g }); t += d + (rnd() < 0.3 ? 120 : 20); }
  const share = feed(L, (t) => { const p = plan.findLast((x) => x.t <= t); return t < p.t + p.d ? p.a + (p.g * (t - p.t)) / p.d : null; }, 20000);
  assert.ok(share < 0.03, `konuşma payı ${share}`); console.log(`ok   konuşma şarkı sayılmıyor (yanlış gösterim %${(share * 100).toFixed(1)})`); }
{ const T = new Talk(); let on = false; for (let t = 0; t < 3000; t += 60) on = T.push(t, 0.003); assert.ok(!on); for (let t = 3000; t < 3600; t += 60) on = T.push(t, 0.05); assert.ok(on); for (let t = 3600; t < 4600; t += 60) on = T.push(t, 0.003); assert.ok(!on); T.push(6000, 0.05); assert.ok(!T.push(6060, 0.003)); }

// Piyano kayıtları tam akortlu mu ve hemen mi başlıyor (kendi algılayıcımızla; ffmpeg gerekir)?
let worst = 0;
for (let m = 36; m <= 84; m += 3) {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', new URL(`../piano/${m}.mp3`, import.meta.url).pathname, '-t', '2', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1e8 });
  const x = new Float32Array(b.buffer, b.byteOffset, b.length >> 2), d = new PitchDetector(48000), v = [];
  for (let i = 0; i + 512 < 72000; i += 512) { const h = d.push(x.subarray(i, i + 512)).hz; if (h && i > 9600) v.push((hzToMidi(h) - m) * 100); }
  v.sort((p, q) => p - q); assert.ok(v.length > 60, `nota ${m}`); worst = Math.max(worst, Math.abs(v[v.length >> 1]));
}
assert.ok(worst < 2.5, `akort hatası ${worst}`); console.log(`ok   mantık testleri; piyano kayıtlarının akort hatası ≤ ${worst.toFixed(1)} sent`);
