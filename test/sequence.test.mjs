// Çalıştır: node test/sequence.test.mjs
import assert from 'node:assert/strict';
import { Sequence } from '../js/sequence.js';
const H = 10.7;
function sing(q, plan) { // plan: [midi|null, ms, vibrato sent]
  let t = 0; const seen = [q.i];
  for (const [m, ms, vib = 25] of plan) for (const e = t + ms; t < e; t += H) if (m !== null && q.add(t, m + (vib / 100) * Math.sin(t * 0.0345))) seen.push(q.i);
  return seen;
}
const run = (notes, plan) => { const q = new Sequence(notes, 20); return { q, seen: sing(q, plan), r: q.results.map((x) => x === null ? null : Math.round(x)) }; };
const near = (a, b) => assert.ok(a.length === b.length && a.every((x, i) => (x === null) === (b[i] === null) && (x === null || Math.abs(x - b[i]) <= 6)), `${a} ≠ ${b}`);
let x;
x = run([60, 67], [[60, 700], [67, 700]]); near(x.r, [0, 0]); assert.ok(x.q.complete); // beşli, bağlı
x = run([60, 64, 67], [[60.1, 700], [null, 300], [64, 700], [null, 300], [66.9, 700]]); near(x.r, [10, 0, -10]); // majör, nefesli
x = run([60, 64, 67, 72], [[60, 600], [64, 600], [67, 600], [72, 600]]); assert.ok(x.q.complete); // dört ses, oktav dahil
x = run([60, 72], [[60, 2000]]); near(x.r, [0, null]); // aynı Do'yu uzatmak ikinci sesi geçirmez
x = run([60, 72], [[60, 700], [null, 300], [60, 700]]); assert.ok(x.q.complete); // nefesten sonra oktav eşittir
x = run([60, 64, 67], [[48, 600], [52, 600], [43, 600]]); assert.ok(x.q.complete); // başka oktavdan
x = run([60, 64, 67], [[64, 800], [67, 800]]); near(x.r, [null, null, null]); assert.equal(x.q.i, 0); assert.ok(x.q.early(64)); // sırasız
x = run([60, 64, 67], [[59.65, 800], [64, 700], [67.4, 900]]); near(x.r, [-35, 0, null]); assert.equal(x.q.i, 2); // biraz pes geçildi; son ses bekliyor
x = run([60, 61], [[60, 700], [61, 700]]); assert.ok(x.q.complete); // yarım ses aralık
x = run([60, 67], [[60, 200], [67, 700]]); near(x.r, [null, null]); // değip geçmek sayılmaz
x = run([60, 67], [[60, 900, 50], [67, 900, 50]]); assert.ok(x.q.complete); assert.deepEqual(x.seen, [0, 1]); // geniş vibrato
x = run([60, 67], [[60, 700], [67, 700], [null, 1000], [55.3, 900], [null, 900], [60, 700]]); near(x.r, [0, null]); assert.equal(x.q.i, 0); // konuşma bozmaz, baştan söyleyince sıfırlanır
{ const a = new Sequence([60, 64, 67], 20), b = new Sequence([60, 64, 67], 20); sing(a, [[60, 700], [64, 700]]); assert.ok(b.unpack(JSON.parse(JSON.stringify(a.pack())))); assert.deepEqual(b.pack(), a.pack()); }
console.log('ok   sıralı söyleme (2, 3, 4 ses)');
