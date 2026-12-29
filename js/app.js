import { Link, cleanCode, newCode, validCode } from './link.js';
import { Mic, Synth, openAudio } from './audio.js';
import { Graph } from './graph.js';
import { Piano } from './piano.js';
import { Tracker, amount, hzToMidi, noteName } from './music.js';
import { connectMidi, midiAlreadyAllowed, midiSupported } from './midi.js';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k, d) => { try { return localStorage.getItem('vm-' + k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('vm-' + k, v); } catch {} },
};
const radio = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
const setRadio = (name, value) => {
  const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
};

const s = {
  role: null, code: '', peer: null, everMet: false, path: null,
  listen: 'speaker', micState: null, letters: store.get('names', 'sol') === 'abc',
  target: null, listening: false, level: 0, block: '',
};
let ctx, synth, mic, link, graph, piano;
const tracker = new Tracker();

// ---------------------------------------------------------------- Giriş ekranı

const params = new URLSearchParams(location.hash.slice(1));
const invited = cleanCode(params.get('oda') || '');
const resumed = cleanCode(params.get('ogretmen') || '');

const LISTEN_HINT = {
  headphones: 'En iyi sonuç: nota çalarken de söyleyebilirsin. Kablolu kulaklık en az gecikmeyi verir.',
  speaker: 'Mikrofon notayı senin sesin sanmasın diye, ölçüm nota susunca başlar.',
};
const joinHint = () => ($('listen-hint').textContent = LISTEN_HINT[radio('listen')]);

$('name').value = store.get('name', '');
setRadio('listen', store.get('listen', 'speaker'));
joinHint();
document.querySelectorAll('input[name=listen]').forEach((r) => r.addEventListener('change', joinHint));

if (validCode(invited)) {
  $('code').value = invited;
  $('host').hidden = true;
}
if (validCode(resumed)) {
  $('join').hidden = true;
  $('host-text').textContent = `${resumed} kodlu odan hazır. Öğrencinin linki aynı kalır.`;
  $('create').textContent = 'Odaya gir';
}
// Aynı sekmede başka bir davet linki açılırsa
addEventListener('hashchange', () => !s.role && location.reload());

const joinError = (text) => {
  $('join-error').textContent = text;
  $('join-error').hidden = !text;
};

$('join').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = cleanCode($('code').value);
  if (!validCode(code)) {
    joinError(code.length < 6 ? 'Oda kodu 6 karakter olmalı.' : 'Bu kod geçerli değil. Öğretmeninin gönderdiği kodu kontrol et.');
    return $('code').focus();
  }
  joinError('');
  s.listen = radio('listen');
  store.set('name', $('name').value.trim());
  store.set('listen', s.listen);
  enter('student', code);
});
$('create').addEventListener('click', () => enter('teacher', validCode(resumed) ? resumed : newCode()));

// ---------------------------------------------------------------- Oda

function enter(role, code) {
  s.role = role;
  s.code = code;
  document.body.dataset.role = role;
  history.replaceState(null, '', `#${role === 'teacher' ? 'ogretmen' : 'oda'}=${code}`);
  $('home').hidden = true;
  $('room').hidden = false;
  $('room-code').textContent = code;
  $('invite-code').textContent = code;

  ctx = openAudio(role === 'student'); // dokunuş anında açılmalı
  synth = new Synth(ctx);
  graph = new Graph($('graph'));
  graph.letters = s.letters;
  setRadio('names', s.letters ? 'abc' : 'sol');
  $('volume').value = store.get('volume', '0.8');
  synth.volume = +$('volume').value;
  ctx.onstatechange = notices;

  if (role === 'student') {
    setRadio('room-listen', s.listen);
    mic = new Mic(ctx, { onFrame: studentFrame, onState: micState });
    mic.start();
  } else {
    setTolerance(+store.get('tol', '20'));
    setRadio('tol', tracker.tol);
    piano = new Piano($('piano'), { onDown: (n) => teacherOn(n, 0.8), onUp: teacherOff });
    piano.letters = s.letters;
    $('oct-down').onclick = () => piano.shift(-1);
    $('oct-up').onclick = () => piano.shift(1);
    midiAlreadyAllowed().then((ok) => ok && startMidi());
    if (!midiSupported()) $('midi').textContent = 'MIDI desteklenmiyor';
  }
  link = new Link({ code, role, name: $('name').value.trim(), on: { peer: onPeer, message: onMessage, path: onPath, full: onFull, replaced: onReplaced } });
  $('invite').hidden = role !== 'teacher';
  listenHint();
  status();
  keepAwake();
  requestAnimationFrame(frame);
}

function onPeer(peer) {
  s.peer = peer;
  s.path = null;
  if (peer) {
    s.everMet = true;
    s.block = '';
    if (s.role === 'student') sendInfo();
    else {
      feed.reset();
      graph.clear();
      tracker.reset(s.target);
    }
  } else {
    synth.allOff();
    s.listening = false;
    s.level = 0;
    if (s.role === 'student') {
      noteSeq.clear();
      lastOn = 0;
    } else s.micState = null;
  }
  $('invite').hidden = s.role !== 'teacher' || !!peer || s.everMet;
  status();
  notices();
}
function onPath(p) {
  tracker.patience = s.role === 'teacher' && !p.direct ? 600 : 300;
  s.path = p;
  status();
}
function onFull() {
  s.block = 'Bu odada şu an başka bir öğrenci var. Yer açılınca otomatik bağlanacaksın.';
  notices();
}
function onReplaced() {
  s.peer = null;
  s.block = 'Bu oda başka bir sekmede ya da cihazda açıldı.';
  s.replaced = true;
  status();
  notices();
}

function onMessage(kind, d) {
  if (s.role === 'student') {
    if (kind === 'note') studentNote(d);
    else if (kind === 'state') {
      setTolerance(d.tol);
      if (d.target !== s.target) setTarget(d.target);
    } else if (kind === 'listen') setListen(d === 'headphones' ? 'headphones' : 'speaker');
  } else if (kind === 'pitch') feed.receive(d);
  else if (kind === 'info') {
    s.listen = d.listen;
    s.micState = d.mic;
    setRadio('room-listen', s.listen);
    sendState();
    listenHint();
    notices();
  }
}
const sendInfo = () => link?.send('info', { listen: s.listen, mic: s.micState });
const sendState = () => link?.send('state', { tol: tracker.tol, target: s.target });

function setTarget(note) {
  s.target = note;
  tracker.reset(note);
  graph.setTarget(performance.now(), note);
  piano?.setTarget(note);
  $('target').textContent = note == null ? '–' : noteName(note, s.letters);
  $('replay').disabled = note == null;
  $('clear').disabled = note == null;
}
function setTolerance(v) {
  tracker.tol = graph.tol = [10, 20, 35].includes(v) ? v : 20;
  $('zone').style.left = `${50 - tracker.tol / 2}%`;
  $('zone').style.width = `${tracker.tol}%`;
}

// --- Öğretmen: nota çalma
let seqBase = 0;
function teacherOn(n, vel) {
  if (n < 21 || n > 108) return;
  if (ctx.state !== 'running') ctx.resume();
  link.send('note', { n, v: Math.round(vel * 100), q: ++seqBase }, { twice: true });
  synth.on(n, vel);
  if (n !== s.target) setTarget(n);
  piano.show(n);
  piano.mark(n, true);
}
function teacherOff(n) {
  link.send('note', { n, v: 0, q: ++seqBase }, { twice: true });
  synth.off(n);
  piano.mark(n, false);
}

// --- Öğrenci: nota alma. İki kanaldan gelen kopyalar ve geç kalan paketler sıra numarasıyla elenir.
const noteSeq = new Map();
let lastOn = 0;
function studentNote({ n, v, q }) {
  if (q <= (noteSeq.get(n) || 0)) return;
  noteSeq.set(n, q);
  if (v > 0) {
    synth.on(n, v / 100);
    if (q > lastOn) {
      lastOn = q;
      if (n !== s.target) setTarget(n);
    }
  } else synth.off(n);
}

// --- Öğrenci: mikrofon -> ekran + öğretmen
const batch = { p: [], t: 0 };
function studentFrame({ hz, rms }) {
  const now = performance.now();
  s.level = Math.max(rms, s.level * 0.85);
  s.listening = s.listen === 'speaker' && synth.audible;
  const midi = hz && !s.listening ? hzToMidi(hz) : null;
  if (midi != null) {
    tracker.add(now, midi);
    graph.add(now, midi);
  }
  batch.p.push(midi == null ? 0 : Math.round(midi * 100));
  if (batch.p.length >= (link?.direct ? 2 : 5)) {
    link?.send('pitch', { t: Math.round(now), h: +((512 / ctx.sampleRate) * 1000).toFixed(2), p: batch.p, r: +s.level.toFixed(4), g: s.listening ? 1 : 0 }, { fast: true });
    batch.p = [];
  }
}

// --- Öğretmen: öğrencinin perde akışını kendi saatine oturt
const feed = {
  reset() {
    this.delays = [];
    this.lastAt = 0;
    this.lastT = -Infinity;
  },
  receive({ t, h, p, r, g }) {
    if (t <= this.lastT) return; // sırası geçmiş paket
    this.lastT = t;
    // Saat farkı + yol gecikmesi: son 3 saniyenin en iyisi. Ağ yavaşlarsa birlikte kayar.
    const now = performance.now();
    this.delays.push({ now, d: now - t });
    while (this.delays[0].now < now - 3000) this.delays.shift();
    const offset = Math.min(...this.delays.map((x) => x.d));
    s.level = r;
    s.listening = !!g;
    p.forEach((c, i) => {
      if (!c) return;
      const at = (this.lastAt = Math.max(this.lastAt, t + offset - (p.length - 1 - i) * h));
      tracker.add(at, c / 100);
      graph.add(at, c / 100);
    });
  },
};
feed.reset();

// ---------------------------------------------------------------- Ekran

let shown = {};
const put = (id, text) => {
  if (shown[id] !== text) $(id).textContent = shown[id] = text;
};
function frame() {
  requestAnimationFrame(frame);
  const now = performance.now();
  graph.draw(now);
  const r = tracker.read(now);
  let word = '';
  let sub = '';
  let side = 'none';
  let calm = true;
  if (s.listening) word = 'Dinle…';
  else if (r.mode === 'idle') {
    if (s.role === 'teacher' && !s.peer) word = s.everMet ? 'Öğrenci bekleniyor' : 'Bir nota çalarak sesi deneyebilirsin';
    else if (s.target == null) word = s.role === 'teacher' ? 'Bir nota çal' : s.peer ? 'Öğretmenin nota çalacak' : 'Sesini deneyebilirsin';
    else word = s.role === 'teacher' ? 'Öğrencinin söylemesi bekleniyor' : 'Şimdi sen söyle';
  } else if (r.side === null) {
    word = noteName(r.midi, s.letters);
    sub = `${r.cents >= 0 ? '+' : '−'}${Math.abs(Math.round(r.cents))} sent`;
    calm = false;
  } else {
    word = r.side === 0 ? 'Tam tonda' : r.side < 0 ? 'Pes' : 'Tiz';
    const dir = r.cents < 0 ? 'pes' : 'tiz';
    sub = Math.round(r.cents) === 0 ? '0 sent' : `${amount(r.cents)} ${dir}`;
    if (r.oct) sub += `, ${Math.abs(r.oct)} oktav ${r.oct < 0 ? 'aşağıdan' : 'yukarıdan'}`;
    if (r.mode === 'last') sub = `Son deneme: ${sub}`;
    side = String(r.side);
    calm = false;
  }
  const active = !s.listening && r.mode !== 'idle';
  put('word', word);
  put('amount', sub);
  put('sung', active ? noteName(r.midi, s.letters) : '–');
  if (shown.side !== side) $('verdict').dataset.side = shown.side = side;
  if (shown.calm !== calm) $('word').classList.toggle('calm', (shown.calm = calm));
  const n = $('needle').style;
  n.opacity = active ? (r.mode === 'last' ? 0.5 : 1) : 0;
  if (active) n.left = `${50 + Math.max(-100, Math.min(100, r.cents)) / 2}%`;
  if (s.role === 'student') $('vu').style.transform = `scaleX(${Math.min(1, Math.max(0, (20 * Math.log10(s.level + 1e-6) + 60) / 50))})`;
}

function status() {
  const el = $('status');
  el.dataset.on = s.peer ? 1 : 0;
  let text;
  if (s.replaced) text = 'Bağlantı kapandı';
  else if (s.peer) text = s.role === 'teacher' ? `${s.peer.name || 'Öğrenci'} bağlı` : 'Bağlandın';
  else if (s.role === 'teacher') text = s.everMet ? 'Öğrencinin bağlantısı koptu' : 'Öğrenci bekleniyor';
  else text = s.everMet ? 'Yeniden bağlanıyor…' : 'Öğretmen aranıyor…';
  el.textContent = text + ' ';
  if (s.peer && s.path) {
    const small = document.createElement('small');
    small.textContent = `${s.path.ms} ms${s.path.direct ? '' : ' · dolaylı'}`;
    el.append(small);
    el.title = s.path.direct ? 'Cihazdan cihaza doğrudan bağlantı' : 'Doğrudan bağlantı kurulamadı; aracı sunucu kullanılıyor';
  }
}

const MIC_TEXT = {
  blocked: ['Mikrofon izni verilmedi. Tarayıcının adres çubuğundan izin verip tekrar dene.', 'Öğrenci mikrofon izni vermedi.'],
  unsupported: ['Bu tarayıcı mikrofonu açamıyor. Linki Safari ya da Chrome’da aç.', 'Öğrencinin tarayıcısı mikrofonu açamıyor; linki Safari ya da Chrome’da açmalı.'],
  missing: ['Mikrofon bulunamadı. Bir mikrofon takıp tekrar dene.', 'Öğrencinin cihazında mikrofon bulunamadı.'],
  busy: ['Mikrofon açılamadı. Başka bir uygulama kullanıyor olabilir.', 'Öğrencinin mikrofonu açılamadı; başka bir uygulama kullanıyor olabilir.'],
  interrupted: ['Mikrofonu başka bir uygulama kullanıyor. Görüntülü görüşme bu cihazdaysa onu başka cihaza al.', 'Öğrencinin mikrofonunu başka bir uygulama kullanıyor (görüntülü görüşme aynı cihazda olabilir).'],
};
function micState(state) {
  s.micState = state;
  sendInfo();
  notices();
}
function notices() {
  let text = '';
  let action = null;
  const bad = MIC_TEXT[s.micState];
  if (s.block) {
    text = s.block;
    if (s.replaced) action = ['Burada kullan', () => location.reload()];
  } else if (ctx && ctx.state !== 'running') {
    text = 'Ses duraklatıldı.';
    action = ['Sesi aç', wake];
  } else if (bad) {
    text = bad[s.role === 'student' ? 0 : 1];
    if (s.role === 'student' && s.micState !== 'unsupported') action = ['Tekrar dene', () => { wake(); mic.start(); }];
  }
  const el = $('notice');
  el.hidden = !text;
  el.firstElementChild.textContent = text;
  const b = el.lastElementChild;
  b.hidden = !action;
  if (action) [b.textContent, b.onclick] = action;
}

// ---------------------------------------------------------------- Denetimler

const inviteUrl = () => `${location.origin}${location.pathname}#oda=${s.code}`;
async function share() {
  const url = inviteUrl();
  const phone = matchMedia('(pointer: coarse)').matches;
  try {
    if (phone && navigator.share) return await navigator.share({ title: 'Vokal Monitör', url });
    await navigator.clipboard.writeText(url);
    flash('Link kopyalandı');
  } catch (e) {
    if (e.name !== 'AbortError') prompt('Davet linki:', url);
  }
}
function flash(text) {
  for (const [id, normal] of [['share', 'Davet linkini kopyala'], ['room-code', s.code]]) {
    $(id).textContent = text;
    setTimeout(() => ($(id).textContent = normal), 1600);
  }
}
$('share').onclick = share;
$('room-code').onclick = share;

let replayTimer;
$('replay').onclick = () => {
  const n = s.target;
  if (n == null) return;
  if (ctx.state !== 'running') ctx.resume();
  clearTimeout(replayTimer);
  if (s.role === 'teacher') {
    teacherOn(n, 0.8);
    replayTimer = setTimeout(() => teacherOff(n), 1500);
  } else {
    synth.on(n, 0.8);
    replayTimer = setTimeout(() => synth.off(n), 1500);
  }
};
$('clear').onclick = () => {
  setTarget(null);
  sendState();
};

async function startMidi() {
  if (!midiSupported()) return alert('MIDI klavye için bu sayfayı bilgisayarda Chrome, Edge ya da Firefox ile aç.');
  try {
    await connectMidi({
      onDown: teacherOn,
      onUp: teacherOff,
      onDevices: (names) => ($('midi').textContent = names.length ? `MIDI: ${names[0]}` : 'MIDI klavyeyi tak'),
    });
    $('midi').disabled = true;
  } catch {
    $('midi').textContent = 'MIDI izni verilmedi';
  }
}
$('midi').onclick = startMidi;

$('open-settings').onclick = () => $('settings').showModal();
document.querySelectorAll('input[name=tol]').forEach((r) => r.addEventListener('change', () => {
  setTolerance(+r.value);
  store.set('tol', r.value);
  sendState();
}));
function setListen(mode) {
  s.listen = mode;
  setRadio('room-listen', mode);
  listenHint();
  if (s.role === 'student') {
    store.set('listen', mode);
    sendInfo();
  }
}
function listenHint() {
  const t = s.role === 'teacher';
  $('room-listen-legend').textContent = t ? 'Öğrenci notayı nereden duyuyor?' : 'Notayı nereden duyuyorsun?';
  $('room-listen-hint').textContent = !t ? LISTEN_HINT[s.listen] : s.listen === 'headphones' ? 'Nota çalarken de ölçüm yapılır.' : 'Mikrofon notayı duymasın diye, ölçüm nota susunca başlar.';
}
document.querySelectorAll('input[name=room-listen]').forEach((r) => r.addEventListener('change', () => {
  setListen(r.value);
  if (s.role === 'teacher') link.send('listen', r.value);
}));
$('volume').addEventListener('input', () => {
  synth.volume = +$('volume').value;
  store.set('volume', $('volume').value);
});
document.querySelectorAll('input[name=names]').forEach((r) => r.addEventListener('change', () => {
  s.letters = r.value === 'abc';
  store.set('names', r.value);
  graph.letters = s.letters;
  piano?.setNames(s.letters);
  if (s.target != null) $('target').textContent = noteName(s.target, s.letters);
}));

// ---------------------------------------------------------------- Yaşam döngüsü

function wake() {
  ctx?.resume().then(notices, () => {});
}
async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !s.role) return;
  wake();
  keepAwake();
  if (s.role === 'student' && s.micState === 'interrupted') mic.start();
});
document.addEventListener('pointerdown', () => ctx && ctx.state !== 'running' && wake(), { capture: true });
addEventListener('pagehide', () => link?.close());
addEventListener('pageshow', (e) => e.persisted && s.role && location.reload());
