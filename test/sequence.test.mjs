// Çalıştır: node test/sequence.test.mjs
import assert from 'node:assert/strict';
import { Question } from '../js/sequence.js';
const H = 10.7;
function run(notes, plan) { // plan: [midi|null, ms, vibrato sent]
  const q = new Question(notes); let t = 0;
  for (const [m, ms, vib = 25] of plan) for (const e = t + ms; t < e; t += H) if (m !== null) q.add(t, m + (vib / 100) * Math.sin(t * 0.0345));
  return q;
}
const is = (q, done, complete) => assert.deepEqual([q.done, q.complete], [done, complete]);
is(run([69], [[69.1, 700]]), 1, true);
is(run([69], [[68.5, 3000]]), 0, false); // pes: istediği kadar denesin, geçmez
is(run([69], [[68.5, 900], [null, 500], [70, 900], [null, 500], [57, 700]]), 1, true); // sınırsız deneme, başka oktav
is(run([69], [[69, 250]]), 0, false); // değip geçmek sayılmaz
{ const q = run([69], [[69, 700], [null, 500], [64, 2000]]); is(q, 1, true); assert.equal(q.open, false); } // doğrudan sonra kilitli
is(run([60, 67], [[60, 700], [67, 700]]), 2, true);
is(run([60, 64, 67], [[60, 700], [null, 300], [64, 700], [null, 300], [66.9, 700]]), 3, true);
is(run([60, 64, 67, 72], [[60, 600], [64, 600], [67, 600], [72, 600]]), 4, true);
is(run([60, 72], [[60, 3000]]), 1, false); // aynı Do'yu uzatmak ikinci sesi geçirmez
is(run([60, 72], [[60, 700], [null, 300], [60, 700]]), 2, true);
is(run([60, 64, 67], [[64, 800], [67, 800]]), 0, false); // sırasız
is(run([60, 64, 67], [[60, 700], [63.5, 900], [67, 900]]), 1, false); // Mi doğru olmadan Sol'e geçilmez
is(run([60, 64, 67], [[60, 700], [63.5, 900], [67, 900], [64, 700], [67, 700]]), 3, true);
is(run([60, 61], [[60, 700], [61, 700]]), 2, true);
is(run([60, 67], [[60, 900, 50], [67, 900, 50]]), 2, true); // geniş vibrato
{ const q = new Question([60, 64]); assert.ok(q.early(64)); assert.ok(!q.early(60.5)); assert.ok(q.unpack([1, 0, 0])); assert.ok(!q.unpack([1, 0, 0])); is(q, 1, false); }
assert.equal(new Question([]).open, false);
console.log('ok   soru akışı: sınırsız deneme, kilitlenme, 1-4 ses');
