// Çalıştır: node test/pitch.test.mjs
import { PitchDetector } from '../js/pitch-worklet.js';
let failed = 0;
const check = (name, ok, info) => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', name, info); };
const HOP = 512;

// Formantlı, gürültülü, isteğe bağlı vibratolu insan sesi benzeri sinyal
function voice(sr, sec, f0, { vib = 0, noise = 0.003, amp = 0.1, formants = [[600, 120], [1100, 150], [2600, 250]], from = 0 } = {}) {
  const n = Math.round(sr * sec), x = new Float32Array(n), truth = new Float32Array(n);
  let ph = 0;
  const gain = (f) => formants.reduce((s, [c, b], i) => s + 1 / (1 + ((f - c) / b) ** 2) / (i + 1), 0.05);
  for (let i = 0; i < n; i++) {
    const f = f0 * 2 ** ((vib * Math.sin((2 * Math.PI * 5.5 * i) / sr)) / 1200);
    truth[i] = f; ph += (2 * Math.PI * f) / sr;
    let s = 0;
    for (let k = 1; k * f0 < Math.min(8000, sr / 2) ; k++) s += (gain(k * f0) / k) * Math.sin(k * ph + k * k);
    x[i] = i < from * sr ? 0 : amp * s;
    x[i] += noise * (Math.random() * 2 - 1);
  }
  return { x, truth };
}
function run(sr, x) {
  const d = new PitchDetector(sr), out = [];
  for (let i = 0; i + HOP <= x.length; i += HOP) out.push(d.push(x.subarray(i, i + HOP)).hz);
  return out;
}
const cents = (a, b) => 1200 * Math.log2(a / b);
const median = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];

for (const sr of [44100, 48000, 96000]) {
  let worstMed = 0, worstErr = 0, minVoiced = 1, octave = 0;
  for (let m = 38; m <= 84; m++) {
    const f0 = 440 * 2 ** ((m - 69) / 12) * 2 ** ((Math.random() - 0.5) / 12);
    const o = run(sr, voice(sr, 0.8, f0).x).slice(8), v = o.filter(Boolean);
    const errs = v.map((h) => cents(h, f0));
    worstMed = Math.max(worstMed, Math.abs(median(errs)));
    const e95 = errs.map(Math.abs).sort((a, b) => a - b)[Math.floor(errs.length * 0.95)];
    worstErr = Math.max(worstErr, e95);
    octave += errs.filter((e) => Math.abs(e) > 100).length;
    minVoiced = Math.min(minVoiced, v.length / o.length);
  }
  check(`${sr} Hz, Re2-Do6 doğruluk`, worstMed < 2 && worstErr < 8 && !octave && minVoiced > 0.95,
    `medyan sapma ≤ ${worstMed.toFixed(2)} sent, %95 ≤ ${worstErr.toFixed(2)} sent, yanlış oktav ${octave}, algılanan ≥ %${(minVoiced * 100).toFixed(0)}`);
}
{ // vibrato izleme + gecikme
  const sr = 48000, { x, truth } = voice(sr, 2, 330, { vib: 50 }), o = run(sr, x);
  let best = [1e9, 0];
  for (let lag = 0; lag < 60; lag++) {
    let s = 0, c = 0;
    o.forEach((h, i) => { const j = (i + 1) * HOP - Math.round(lag * sr / 1000); if (i > 10 && h) { s += Math.abs(cents(h, truth[j])); c++; } });
    if (s / c < best[0]) best = [s / c, lag];
  }
  check('vibrato (±50 sent) izleme', best[0] < 5 && best[1] < 30, `ort. hata ${best[0].toFixed(1)} sent, izleme gecikmesi ${best[1]} ms`);
}
{ // sesin başlamasından ilk sonuca
  const sr = 48000, L = [110, 220, 440].map((f) => { const o = run(sr, voice(sr, 1, f, { from: 0.5 }).x); const i = o.findIndex((h, i) => i * HOP / sr > 0.45 && h && Math.abs(cents(h, f)) < 15); return Math.round((i + 1) * HOP / sr * 1000 - 500); });
  check('ses başlangıcından ilk doğru sonuca', L.every((l) => l > 0 && l < 90), `110/220/440 Hz: ${L.join(' / ')} ms`);
}
{ // sessizlik ve gürültü perde üretmemeli
  const sr = 48000, n = new Float32Array(sr * 2).map(() => 0.05 * (Math.random() * 2 - 1));
  const o = run(sr, n); check('beyaz gürültü yok sayılıyor', o.filter(Boolean).length <= 2, `${o.filter(Boolean).length}/${o.length} kare`);
  const q = run(sr, voice(sr, 1, 220, { amp: 0.012, noise: 0.0005 }).x).slice(8); check('kısık ses algılanıyor', q.filter(Boolean).length / q.length > 0.9, `%${Math.round(100 * q.filter(Boolean).length / q.length)}`);
}
{ const sr = 48000, x = voice(sr, 10, 220).x, t = performance.now(); run(sr, x); const p = (performance.now() - t) / 100; check('işlemci yükü', p < 15, `%${p.toFixed(1)} (tek çekirdek)`); }
process.exit(failed ? 1 : 0);
