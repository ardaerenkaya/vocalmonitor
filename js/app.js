import { Link, cleanCode, newCode, validCode } from './link.js';
import { Mic, PianoSound, openAudio, preloadPiano } from './audio.js';
import { Graph } from './graph.js';
import { Piano } from './piano.js';
import { Tracker, amount, hzToMidi, noteName, sideName, verdict } from './music.js';
import { Sequence } from './sequence.js';
import { Keyboard } from './keyboard.js';
import { connectMidi, midiSupported } from './midi.js';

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
  role: null, code: '', peer: null, everMet: false, path: null, metAt: 0,
  listen: 'speaker', micState: null, micOn: true, camOn: false, peerCam: false,
  notes: [], q: 0, seq: null, listening: false, level: 0, block: '', silent: false,
};
let ctx, synth, mic, link, graph, piano;
const tracker = new Tracker();
preloadPiano(); // giriş ekranındayken insin; ilk nota beklemesin

// ---------------------------------------------------------------- Giriş ekranı

// Öğrenci davet linkiyle (#oda=KOD) gelir. Linksiz açılan sayfa öğretmenindir; odası hep aynı kalır.
const params = new URLSearchParams(location.hash.slice(1));
const invited = cleanCode(params.get('oda') || '');
const resumed = cleanCode(params.get('ogretmen') || store.get('room', ''));

const LISTEN_HINT = {
  headphones: 'Böylesi en iyisi. Kablolu kulaklık Bluetooth’tan daha az gecikir.',
  speaker: 'Kulaklıkla çok daha iyi çalışır. Kulaklıksız, ölçüm nota susunca başlar.',
};
const joinHint = () => ($('listen-hint').textContent = LISTEN_HINT[radio('listen')]);

$('name').value = store.get('name', '');
setRadio('listen', store.get('listen', 'speaker'));
joinHint();
document.querySelectorAll('input[name=listen]').forEach((r) => r.addEventListener('change', joinHint));

const showJoin = () => {
  $('host').hidden = true;
  $('join').hidden = false;
};
if (validCode(invited)) {
  $('code').value = invited;
  $('code-field').hidden = true;
  showJoin();
}
$('have-code').addEventListener('click', () => {
  showJoin();
  $('code').focus();
});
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
  $('invite-code').textContent = code;

  ctx = openAudio(); // dokunuş anında açılmalı
  synth = new PianoSound(ctx);
  graph = new Graph($('graph'));
  ctx.onstatechange = notices;
  $('zone').style.left = `${50 - tracker.tol / 2}%`;
  $('zone').style.width = `${tracker.tol}%`;

  mic = new Mic(ctx, { onFrame: role === 'student' ? studentFrame : null, onTrack: sendVoice, onState: micState });
  if (role === 'teacher') {
    store.set('room', code);
    piano = new Piano($('piano'), { onDown: (n) => teacherOn(n, 0.8), onUp: teacherOff, onLift: teacherLift });
    new Keyboard(piano);
    $('oct-down').onclick = () => piano.shift(-1);
    $('oct-up').onclick = () => piano.shift(1);
  }
  link = new Link({ code, role, name: $('name').value.trim(), on: { peer: onPeer, message: onMessage, path: onPath, media: onMedia, full: onFull, replaced: onReplaced } });
  $('invite').hidden = role !== 'teacher';
  phonesLabel();
  status();
  keepAwake();
  // İzin pencereleri üst üste binmesin: önce mikrofon, sonra MIDI
  startMic().then(() => role === 'teacher' && startMidi());
  requestAnimationFrame(frame);
}

function onPeer(peer) {
  s.peer = peer;
  s.path = null;
  if (peer) {
    s.everMet = true;
    s.metAt = Date.now();
    s.block = '';
    if (s.role === 'student') sendInfo();
    else {
      sendState();
      feed.reset();
      graph.clear();
      setTarget(s.notes);
    }
  } else {
    synth.allOff();
    s.peerCam = false;
    videos();
    s.listening = false;
    s.level = 0;
    if (s.role === 'student') {
      noteSeq.clear();
      s.q = 0;
    } else s.micPeer = null;
  }
  $('invite').hidden = s.role !== 'teacher' || !!peer || s.everMet;
  status();
  notices();
}
function onPath(p) {
  tracker.patience = s.role === 'teacher' && !p.direct ? 600 : 300;
  s.path = p;
  status();
  notices();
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
  if (kind === 'cam') {
    s.peerCam = !!d;
    videos();
  } else if (s.role === 'student') {
    if (kind === 'note') studentNote(d);
    else if (kind === 'target') d.q > s.q && setTarget(d.notes, d.q);
    else if (kind === 'state') {
      if (d.q !== s.q || String(d.notes) !== String(s.notes)) setTarget(d.notes, d.q);
      s.peerCam = d.cam;
      videos();
    }
  } else if (kind === 'pitch') feed.receive(d);
  else if (kind === 'info') {
    s.micPeer = d.mic;
    s.peerCam = d.cam;
    videos();
    sendState();
    notices();
  }
}
const sendInfo = () => link?.send('info', { mic: s.micState, cam: s.camOn });
const sendState = () => link?.send('state', { notes: s.notes, q: s.q, cam: s.camOn });

/** notes: kalından inceye; tek nota ya da akor */
function setTarget(notes, q = s.q) {
  s.notes = notes;
  s.q = q;
  s.seq = new Sequence(notes, tracker.tol);
  piano?.setTarget(notes);
  step();
}
function step() {
  const note = s.notes[s.seq.i] ?? null;
  tracker.retarget(note);
  graph.setTarget(performance.now(), s.notes, s.seq.i);
  $('target').textContent = note == null ? '–' : noteName(note);
}

// --- Öğretmen: nota çalma
let seqBase = 0;
const down = new Set(); // sesi süren notalar
const pressed = new Set(); // parmağın hâlâ üstünde olduğu tuşlar
const CHORD_MS = 130; // bu arayla basılanlar aynı anda sayılır
const ROLL_MS = 300; // tek tek eklenip birlikte tutulanlar da akordur
const MAX_VOICES = 6;
let group = [];
let groupAt = 0;

/** Birlikte basılan notaları tek hedefte toplar; art arda çalınanlar ayrı hedeftir. */
function gather(n) {
  const now = performance.now();
  const together = group.length && now - groupAt < CHORD_MS && group.every((m) => pressed.has(m));
  pressed.add(n);
  groupAt = now;
  aim(together ? [...group, n] : [n]);
  const all = [...pressed];
  if (all.length > 1) {
    setTimeout(() => {
      if (all.every((m) => pressed.has(m)) && all.length >= pressed.size && String(sorted(all)) !== String(group)) aim(all);
    }, ROLL_MS);
  }
}
const sorted = (a) => [...new Set(a)].sort((x, y) => x - y).slice(0, MAX_VOICES);
function aim(notes) {
  group = sorted(notes);
  if (group.length === 1 && String(group) === String(s.notes)) return; // aynı nota yeniden: denemeler dursun
  setTarget(group, s.q + 1);
  link.send('target', { notes: s.notes, q: s.q }, { twice: true });
}
const teacherLift = (n) => pressed.delete(n);

function teacherOn(n, vel) {
  if (n < 21 || n > 108) return;
  if (ctx.state !== 'running') ctx.resume();
  link.send('note', { n, v: Math.round(vel * 100), q: ++seqBase }, { twice: true });
  synth.on(n, vel);
  down.add(n);
  mic.duck(true);
  gather(n);
  piano.show(n);
  piano.mark(n, true);
}
function teacherOff(n) {
  link.send('note', { n, v: 0, q: ++seqBase }, { twice: true });
  synth.off(n);
  down.delete(n);
  pressed.delete(n);
  if (!down.size) mic.duck(false);
  piano.mark(n, false);
}

// --- Öğrenci: nota alma. İki kanaldan gelen kopyalar ve geç kalan paketler sıra numarasıyla elenir.
const noteSeq = new Map();
function studentNote({ n, v, q }) {
  if (q <= (noteSeq.get(n) || 0)) return;
  noteSeq.set(n, q);
  if (v > 0) {
    synth.on(n, v / 100);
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
    if (s.seq?.add(now, midi)) step();
    tracker.add(now, midi);
    graph.add(now, midi);
  }
  batch.p.push(midi == null ? 0 : Math.round(midi * 100));
  if (batch.p.length >= (link?.direct ? 2 : 5)) {
    link?.send('pitch', { t: Math.round(now), h: +((512 / ctx.sampleRate) * 1000).toFixed(2), p: batch.p, r: +s.level.toFixed(4), g: s.listening ? 1 : 0, x: s.notes.length > 1 ? [s.q, ...s.seq.pack()] : 0 }, { fast: true });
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
  receive({ t, h, p, r, g, x }) {
    if (t <= this.lastT) return; // sırası geçmiş paket
    this.lastT = t;
    // Saat farkı + yol gecikmesi: son 3 saniyenin en iyisi. Ağ yavaşlarsa birlikte kayar.
    const now = performance.now();
    this.delays.push({ now, d: now - t });
    while (this.delays[0].now < now - 3000) this.delays.shift();
    const offset = Math.min(...this.delays.map((x) => x.d));
    s.level = r;
    s.listening = !!g;
    if (x && x[0] === s.q && s.seq.unpack(x.slice(1))) step();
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
  const chord = s.notes.length > 1;
  if (s.listening) word = 'Dinle…';
  else if (chord && s.seq.complete && r.mode !== 'live') {
    const good = s.seq.results.filter((c) => Math.abs(c) <= tracker.tol).length;
    word = 'Tamamlandı';
    sub = `Tam tonda: ${good} / ${s.notes.length}`;
    side = good === s.notes.length ? '0' : 'none';
    calm = false;
  } else if (chord && r.mode === 'live' && s.seq.early(r.midi)) {
    word = `Önce ${noteName(s.notes[s.seq.i])}`;
    sub = 'Kalından inceye, sırayla';
  } else if (r.mode === 'idle') {
    if (s.role === 'teacher' && !s.peer) word = s.everMet ? 'Öğrenci bekleniyor' : 'Bir nota çalarak sesi deneyebilirsin';
    else if (!s.notes.length) word = s.role === 'teacher' ? 'Bir nota çal' : s.peer ? 'Öğretmenin nota çalacak' : 'Sesini deneyebilirsin';
    else if (chord) word = s.seq.i ? `Sıradaki: ${noteName(s.notes[s.seq.i])}` : 'Kalından inceye, sırayla';
    else word = s.role === 'teacher' ? 'Öğrencinin söylemesi bekleniyor' : 'Şimdi sen söyle';
  } else if (r.side === null) {
    word = noteName(r.midi);
    sub = `${r.cents >= 0 ? '+' : '−'}${Math.abs(Math.round(r.cents))} sent`;
    calm = false;
  } else {
    word = verdict(r.cents, r.side);
    sub = Math.round(r.cents) === 0 ? '0 sent' : `${amount(r.cents)} ${sideName(r.cents)}`;
    if (r.mode === 'last') sub = chord && s.seq.held ? `Sıradaki: ${noteName(s.notes[s.seq.i + 1])}` : `Son deneme: ${sub}`;
    side = String(r.side);
    calm = false;
  }
  const active = !s.listening && r.mode !== 'idle';
  put('word', word);
  put('amount', sub);
  steps();
  put('sung', active ? noteName(r.midi) : '–');
  if (shown.side !== side) $('verdict').dataset.side = shown.side = side;
  if (shown.calm !== calm) $('word').classList.toggle('calm', (shown.calm = calm));
  const n = $('needle').style;
  n.opacity = active ? (r.mode === 'last' ? 0.5 : 1) : 0;
  if (active) n.left = `${50 + Math.max(-100, Math.min(100, r.cents)) / 2}%`;
  if (s.role === 'student') $('vu').style.transform = `scaleX(${Math.min(1, Math.max(0, (20 * Math.log10(s.level + 1e-6) + 60) / 50))})`;
}

// Akorun sesleri: söylenen, sıradaki, bekleyen
function steps() {
  const { notes, seq } = s;
  const key = notes.length > 1 ? `${notes}|${seq.i}|${seq.results.map((c) => c === null ? '' : Math.round(c))}` : '';
  if (shown.steps === key) return;
  shown.steps = key;
  $('steps').hidden = !key;
  $('steps').replaceChildren(...(key ? notes : []).map((n, i) => {
    const li = document.createElement('li');
    const c = seq.results[i];
    const ok = c !== null && Math.abs(c) <= tracker.tol;
    li.textContent = noteName(n);
    if (c !== null) {
      li.dataset.side = ok ? 0 : Math.sign(c);
      const small = document.createElement('small');
      small.textContent = ok ? '✓' : `${Math.abs(Math.round(c))} ${sideName(c)}`;
      li.append(' ', small);
    }
    if (i === seq.i && !seq.complete) li.setAttribute('aria-current', 'step');
    return li;
  }));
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
  busy: ['Mikrofon açılamadı. Meet gibi başka bir uygulama açıksa kapatıp tekrar dene.', 'Öğrencinin mikrofonu açılamadı; Meet gibi başka bir uygulama açıksa kapatmalı.'],
  interrupted: ['Mikrofonu başka bir uygulama kullanıyor. Meet açıksa kapat.', 'Öğrencinin mikrofonunu başka bir uygulama kullanıyor; Meet açıksa kapatmalı.'],
};
function micState(state) {
  s.micState = state;
  if (s.role === 'student') sendInfo();
  notices();
}
function notices() {
  let text = '';
  let action = null;
  const bad = MIC_TEXT[s.micState];
  const badPeer = MIC_TEXT[s.micPeer];
  const noCall = s.peer && s.path && !s.path.direct && Date.now() - s.metAt > 13000;
  if (s.block) {
    text = s.block;
    if (s.replaced) action = ['Burada kullan', () => location.reload()];
  } else if (ctx && ctx.state !== 'running') {
    text = 'Ses duraklatıldı.';
    action = ['Sesi aç', wake];
  } else if (s.silent) {
    text = 'Karşı tarafın sesi kapalı.';
    action = ['Sesi aç', playVoice];
  } else if (bad) {
    text = bad[0];
    if (s.micState !== 'unsupported') action = ['Tekrar dene', () => { wake(); startMic(); }];
  } else if (badPeer) text = badPeer[1];
  else if (noCall) text = 'Bu ağda sesli görüşme kurulamadı. Nota ve grafik çalışıyor; konuşmak için Meet’i kullanın.';
  else if (s.camError) text = s.camError;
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
  for (const [id, normal] of [['share', 'Davet linkini kopyala'], ['room-code', 'Davet linki']]) {
    $(id).textContent = text;
    setTimeout(() => ($(id).textContent = normal), 1600);
  }
}
$('share').onclick = share;
$('room-code').onclick = share;

async function startMidi() {
  if (!midiSupported()) return;
  try {
    await connectMidi({
      onDown: teacherOn,
      onUp: teacherOff,
      onLift: teacherLift,
      onDevices: (names) => ($('midi').textContent = names.length ? `MIDI: ${names[0]}` : ''),
    });
  } catch {} // izin yoksa ekran piyanosu kullanılır
}

// ---------------------------------------------------------------- Görüşme

let voiceTrack = null;
let camera = null;

function startMic() {
  // Öğretmen konuşuyor: yankı bastırma açık. Öğrenci kulaklıklıysa sesi hiç işlenmeden gider.
  return mic.start(s.role === 'teacher' ? { echo: true, gain: true } : { echo: s.listen === 'speaker', gain: false });
}
function sendVoice(track) {
  voiceTrack = track;
  link?.setTrack('audio', s.micOn ? track : null);
}
$('mic-btn').onclick = () => {
  s.micOn = !s.micOn;
  $('mic-btn').setAttribute('aria-pressed', s.micOn);
  link.setTrack('audio', s.micOn ? voiceTrack : null);
};

$('cam-btn').onclick = async () => {
  const btn = $('cam-btn');
  btn.disabled = true;
  s.camError = '';
  if (camera) {
    camera.getTracks().forEach((t) => t.stop());
    camera = null;
  } else {
    try {
      camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } } });
    } catch (e) {
      s.camError = e.name === 'NotAllowedError' ? 'Kamera izni verilmedi. Tarayıcının adres çubuğundan izin verebilirsin.' : 'Kamera açılamadı.';
    }
  }
  s.camOn = !!camera;
  $('self').srcObject = camera;
  link.setTrack('video', camera?.getVideoTracks()[0] || null);
  link.send('cam', s.camOn ? 1 : 0);
  btn.setAttribute('aria-pressed', s.camOn);
  btn.disabled = false;
  videos();
  notices();
};

function onMedia(tracks) {
  const of = (kind) => new MediaStream(tracks.filter((t) => t.kind === kind));
  $('remote').srcObject = of('video');
  $('voice').srcObject = of('audio');
  playVoice();
}
function playVoice() {
  $('voice').play().then(() => (s.silent = false), (e) => e.name === 'NotAllowedError' && (s.silent = true)).then(notices);
  $('remote').play().catch(() => {});
}
function videos() {
  $('remote').hidden = !s.peerCam;
  $('self').hidden = !s.camOn;
  $('videos').hidden = !s.peerCam && !s.camOn;
  if (s.peerCam) $('remote').play().catch(() => {});
}

// Öğrenci: ders sırasında kulaklık takar ya da çıkarırsa
function phonesLabel() {
  const on = s.listen === 'headphones';
  $('phones').textContent = on ? 'Kulaklık takılı' : 'Kulaklık takılı değil';
}
$('phones').onclick = () => {
  s.listen = s.listen === 'headphones' ? 'speaker' : 'headphones';
  store.set('listen', s.listen);
  phonesLabel();
  startMic(); // yankı bastırma ayarı değişti
};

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
  if (s.micState === 'interrupted') startMic();
});
document.addEventListener('pointerdown', () => ctx && ctx.state !== 'running' && wake(), { capture: true });
addEventListener('pagehide', () => link?.close());
addEventListener('pageshow', (e) => e.persisted && s.role && location.reload());
