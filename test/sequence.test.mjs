// Çalıştır: node test/sequence.test.mjs
import assert from 'node:assert/strict';
import { Gate, Question } from '../js/sequence.js';
import { VoiceSender, decode, encode } from '../js/voice.js';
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

{ // Hoparlörden dönen nota ve kuyruğu ölçülmez; sonra söylenen ölçülür
  const g = new Gate(); const at = (t, loud, voiced) => g.push(t, loud, voiced);
  assert.ok(at(0, false, true));
  for (let t = 10; t < 1000; t += 10) assert.ok(!at(t, true, true));
  for (let t = 1000; t < 1300; t += 10) assert.ok(!at(t, false, true)); // kuyruk
  for (let t = 1300; t < 1370; t += 10) assert.ok(!at(t, false, false));
  at(1390, false, false); assert.ok(at(1400, false, true)); // nefes, sonra şarkı
  at(2000, true, true); assert.ok(!at(2500, false, true)); assert.ok(at(2650, false, true)); // ara vermeden söyleyen de ölçülür
}
console.log('ok   yankı kapısı');
{ // Yedek ses hattı: kodla-çöz sadakati ve sessizlikte susma
  const pcm = Int16Array.from({ length: 16000 }, (_, i) => 8000 * Math.sin((i * 2 * Math.PI * 220) / 16000) + 2000 * Math.sin((i * 2 * Math.PI * 1800) / 16000));
  const st = { value: 0, index: 0 }; let err = 0, sig = 0;
  for (let k = 0; k + 1280 <= pcm.length; k += 1280) {
    const a = pcm.subarray(k, k + 1280), b = decode(encode(a, st));
    assert.equal(b.length, 1280);
    if (k) a.forEach((x, i) => { sig += x * x; err += (x - b[i]) ** 2; });
  }
  const snr = 10 * Math.log10(sig / err); assert.ok(snr > 20, `SNR ${snr}`);
  const sent = []; const v = new VoiceSender((d) => sent.push(d)); const hush = new Int16Array(1280);
  for (let i = 0; i < 20; i++) v.push(hush);
  assert.equal(sent.length, 0);
  v.push(pcm.subarray(0, 1280)); assert.equal(sent.length, 2); // kelimenin başı da gider
  for (let i = 0; i < 20; i++) v.push(hush);
  assert.equal(sent.length, 10); assert.equal(sent.at(-1).z, 1);
  console.log(`ok   yedek ses kodlaması (${snr.toFixed(0)} dB)`);
}

is(run([69], [[69.5, 200], [69.1, 260], [68.6, 120], [69, 300]]), 1, true); // dalgalı acemi sesi
is(run([69], [[69, 340], [null, 200], [69, 340], [null, 200], [69, 340]]), 1, true); // kısa kısa
is(run([69], [[68.4, 4000, 60]]), 0, false); // geniş vibratolu pes ses geçmez
{ // Nota sürerken: sızan piyano ölçülmez, ondan güçlü öğrenci sesi ölçülür
  const g = new Gate(); g.note(0); let leaked = 0;
  for (let t = 0; t < 2000; t += 10) leaked += g.push(t, true, true, 0.05 * Math.exp(-t / 1500));
  assert.equal(leaked, 0);
  assert.ok(g.push(2010, true, true, 0.15));
  const k = new Gate(); k.note(0); // gerçek kulaklık: sızıntı yok, kısık ses bile hemen ölçülür
  for (let t = 0; t < 600; t += 10) k.push(t, true, false, 0.0005);
  assert.ok(k.push(610, true, true, 0.01));
}
console.log('ok   acemi sesi ve nota sürerken söyleme');
