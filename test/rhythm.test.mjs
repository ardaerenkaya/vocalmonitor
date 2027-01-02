// Çalıştır: node test/rhythm.test.mjs
import assert from 'node:assert/strict';
import { ClapDetector } from '../js/clap-worklet.js';
import { Recorder, Rhythm, clean, judge, randomRhythm } from '../js/rhythm.js';

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = () => rnd() * 2 - 1;
/** Yapay alkış: 3 mikro çarpma, parlak gürültü, isteğe bağlı oda yankısı */
function clap(x, sr, at, amp, { decay = 0.012, room = 0, rt = 0.4 } = {}) {
  let lp = 0;
  for (let i = 0; i < sr * (room ? rt : 0.12); i++) {
    const t = i / sr;
    let e = 0;
    for (const d of [0, 0.004, 0.009]) if (t >= d) e += Math.exp(-(t - d) / decay) * 0.5;
    if (room && t > 0.005) e += room * Math.exp((-6.9 * t) / rt);
    lp += 0.55 * (noise() - lp);
    const k = Math.round(at * sr) + i;
    if (k < x.length) x[k] += amp * e * lp;
  }
}
function run(x, sr) {
  const d = new ClapDetector(sr);
  const out = [];
  for (let i = 0; i + 128 <= x.length; i += 128) { const r = d.push(x.subarray(i, i + 128)); if (r) out.push(r); }
  return out;
}
for (const sr of [44100, 48000]) for (const [amp, o] of [[0.8, {}], [0.08, {}], [0.5, { room: 0.12, rt: 0.5 }], [0.4, { decay: 0.02, room: 0.15, rt: 0.8 }]]) {
  const at = [0.5, 1, 1.25, 1.5, 1.625, 1.75, 2.5, 3.1];
  const x = Float32Array.from({ length: sr * 4 }, () => noise() * 0.0015);
  for (const t of at) clap(x, sr, t, amp * (0.6 + 0.4 * rnd()), o);
  const got = run(x, sr);
  assert.equal(got.length, at.length, `${sr} ${amp} ${JSON.stringify(o)}: ${got.map((g) => g.t.toFixed(3))}`);
  got.forEach((g, i) => assert.ok(Math.abs(g.t - at[i]) < 0.005, `${g.t} ${at[i]}`));
}
{ // şarkı, piyano benzeri nota, boğuk tıkırtı, uzun "s" alkış değildir
  const sr = 48000;
  const x = Float32Array.from({ length: sr * 6 }, () => noise() * 0.0015);
  const add = (at, len, f) => { for (let i = 0; i < len * sr; i++) x[Math.round(at * sr) + i] += f(i / sr); };
  const tone = (f0, t) => [1, .7, .5, .4, .3, .2, .15, .1, .08, .06].reduce((s, a, k) => s + a * Math.sin(2 * Math.PI * f0 * (k + 1) * t), 0) * 0.15;
  add(0.5, 1, (t) => tone(220, t) * Math.min(1, t / 0.005));
  add(2, 1.5, (t) => tone(523, t) * Math.exp(-t / 0.5));
  add(4, 0.1, (t) => Math.sin(2 * Math.PI * 130 * t) * Math.exp(-t / 0.02) * 0.6);
  add(5, 0.3, () => noise() * 0.1);
  assert.deepEqual(run(x, sr), []);
}
console.log('ok   alkış algılama: güçlü, kısık, yankılı oda; şarkı ve nota sayılmıyor');

const B = [0, 500, 750, 1000, 1500];
const shake = (b, s, k = 1) => b.map((t) => t * k + noise() * s);
for (let i = 0; i < 300; i++) {
  assert.ok(judge(B, shake(B, 22)).ok);
  assert.ok(judge(B, shake(B, 18, 0.85)).ok);
  assert.ok(judge(B, shake(B, 18, 1.2)).ok);
}
const why = (b, c) => { const r = judge(b, c); return r.ok ? 'ok' : r.why + (r.at ? r.at : ''); };
assert.equal(why(B, [0, 500, 1000, 1500]), 'few');
assert.equal(why(B, [0, 250, 500, 750, 1000, 1500]), 'many');
assert.equal(why(B, [0, 500, 875, 1000, 1500]), 'late3');
assert.equal(why([0, 500, 1000, 1500], [0, 500, 850, 1350]), 'early3');
assert.equal(why(B, B.map((t) => t / 2)), 'fast');
assert.equal(why(B, B.map((t) => t * 1.7)), 'slow');
assert.equal(why([0, 500, 750, 1000], [0, 500, 875, 1000]), 'late3'); // eşit sekizlik ≠ noktalı
assert.equal(why([0, 500, 875, 1000], [0, 500, 750, 1000]), 'early3');
assert.notEqual(why([0, 500, 1000], [0, 250, 1000]), 'ok');
assert.notEqual(why([0, 250, 500, 1000], [0, 500, 750, 1000]), 'ok'); // aynı sayı, başka ritim
assert.deepEqual(judge([0, 500, 750, 1000, 1500], [0, 500, 880, 1000, 1500]).good, [true, true, false, true, true]);
assert.deepEqual(clean([{ t: 100, p: 0.3 }, { t: 300, p: 0.01 }, { t: 600, p: 0.25 }]), [0, 500]);
{ // iki deneme: eksik, sonra doğru; sonra kilitli
  const q = new Rhythm(B);
  const play = (b, t0) => { for (const t of b) { assert.ok(!q.tick(t0 + t)); q.clap(t0 + t, 0.3); } };
  play([0, 500, 750], 1000); assert.ok(q.tick(4500)); assert.equal(q.result.why, 'few'); assert.ok(q.open);
  play(B, 6000); assert.ok(!q.tick(7600)); assert.ok(q.tick(8500)); assert.ok(q.complete);
  q.clap(9000, 0.3); assert.ok(!q.tick(20000)); assert.ok(q.complete);
  const t = new Rhythm(B); t.follow([0, 510], false); t.follow([0, 510, 760, 990, 1500], true); assert.ok(t.complete);
}
{ const r = new Recorder(); for (const t of B) { r.clap(t + 50, 0.2); assert.ok(!r.ended(t + 400)); } assert.ok(r.ended(4000)); assert.deepEqual(r.beats, B); }
for (let i = 0; i < 500; i++) { const r = randomRhythm(i % 2); assert.equal(r.at(-1), 2400); assert.ok(r.length >= 3 && r.length <= 14); }
console.log('ok   ritim: hız farkı, eksik/fazla, erken/geç, noktalı ayrımı');
