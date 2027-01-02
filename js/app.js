import { Link, cleanCode, newCode, validCode } from './link.js';
import { ClapSound, Mic, PianoSound, clapNode, openAudio, preloadPiano } from './audio.js';
import { Stage } from './stage.js';
import { Piano } from './piano.js';
import { Listener, TOLERANCE, advice, hzToMidi, noteName } from './music.js';
import { Gate, Question, Talk } from './sequence.js';
import { FarVoice, VoiceSender } from './voice.js';
import { VideoReceiver, VideoSender, canDecode } from './relay-video.js';
import { Keyboard } from './keyboard.js';
import { connectMidi, midiSupported } from './midi.js';
import { CAM_TEXT, DevicePanel, MIC_TEXT, onGranted, openCam, reason, routeOutput } from './devices.js';
import { Recorder, Rhythm, rhythmAdvice } from './rhythm.js';
import { Solo } from './solo.js';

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
  question: new Question([]), q: 0, playing: false, level: 0, teacherTalks: false, block: '', silent: false,
  rec: null, peerRec: false, // ritim kaydı: bu cihazda / öğretmende
};
let ctx, synth, clapper, mic, link, stage, piano, far;
const listener = new Listener();
preloadPiano(); // giriş ekranındayken insin; ilk nota beklemesin

// ---------------------------------------------------------------- Giriş ekranı

// Öğrenci davet linkiyle (#oda=KOD) gelir. Linksiz açılan sayfa öğretmenindir.
// Her derste yeni kod verilir; yalnızca ders sırasında yenilenen sekme aynı odaya döner.
const params = new URLSearchParams(location.hash.slice(1));
const invited = cleanCode(params.get('oda') || '');
const RESUME_MS = 10 * 60000;
const lesson = {
  read() {
    try {
      const { code, at } = JSON.parse(sessionStorage.getItem('vm-lesson'));
      return validCode(code) && Date.now() - at < RESUME_MS ? code : '';
    } catch { return ''; }
  },
  save: () => { try { sessionStorage.setItem('vm-lesson', JSON.stringify({ code: s.code, at: Date.now() })); } catch {} },
};
const resumed = lesson.read();
try { localStorage.removeItem('vm-room'); } catch {} // eski sürümün sabit odası

const LISTEN_HINT = {
  headphones: 'Böylesi en iyisi. Kablolu kulaklık Bluetooth’tan daha az gecikir.',
  speaker: 'Olur. Kulaklıkla ses daha temiz gider.',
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
$('resume').hidden = !resumed;
$('create').textContent = resumed ? 'Yeni ders başlat' : 'Derse başla';
$('create').className = resumed ? '' : 'primary';
$('resume').addEventListener('click', () => enter('teacher', resumed));
$('create').addEventListener('click', () => enter('teacher', newCode()));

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
  clapper = new ClapSound(ctx);
  stage = new Stage($('graph'));
  if (ctx.audioWorklet) far = new FarVoice(ctx);
  ctx.onstatechange = notices;

  mic = new Mic(ctx, { onFrame: role === 'student' ? studentFrame : null, onTrack: sendVoice, onState: micState, onVoice: relayVoice, onClap: role === 'student' ? studentClap : teacherClap });
  if (role === 'teacher') {
    lesson.save();
    setInterval(lesson.save, 20000);
    piano = new Piano($('piano'), { onDown: (n) => teacherOn(n, 0.8), onUp: teacherOff, onLift: teacherLift });
    new Keyboard(piano);
    $('oct-down').onclick = () => piano.shift(-1);
    $('oct-up').onclick = () => piano.shift(1);
    setInterval(teacherVoice, 60);
    setInterval(watchRecording, 100);
  } else {
    setInterval(watchTeacher, 60);
    setInterval(watchClaps, 60);
    if (far) clapNode(ctx, (c) => (farClapAt = c.t)).then((n) => far.listenWith(n)).catch(() => {});
  }
  routeOutput(ctx, $('voice'));
  onGranted('microphone', () => s.micState !== 'ok' && startMic());
  link = new Link({ code, role, name: $('name').value.trim(), on: { peer: onPeer, message: onMessage, path: onPath, media: onMedia, full: onFull, replaced: onReplaced } });
  $('invite').hidden = role !== 'teacher';
  phonesLabel();
  status();
  keepAwake();
  // İzin pencereleri üst üste binmesin: önce mikrofon, sonra MIDI
  startMic().then(() => role === 'teacher' && startMidi());
  requestAnimationFrame(frame);
  s.enteredAt = Date.now();
  setInterval(() => {
    if (s.micState === 'ok' && mic.dead) micState('dead');
    else if (s.micState === 'dead' && !mic.dead) micState('ok');
    notices();
  }, 3000);
}

function onPeer(peer) {
  s.peer = peer;
  s.path = null;
  spareVideo.reset();
  if (peer) {
    s.everMet = true;
    s.metAt = Date.now();
    s.block = '';
    if (s.role === 'student') sendInfo();
    else {
      sendState();
      feed.reset();
    }
  } else {
    synth.allOff();
    s.peerCam = false;
    videos();
    s.playing = s.teacherTalks = s.peerRec = false;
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
  listener.patience = s.role === 'teacher' && !p.direct ? 300 : 0;
  s.path = p;
  videos();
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
  if (kind === 'video') spareVideo.receive(d).catch((e) => console.warn('yedek görüntü', e));
  else if (kind === 'vfb') spareCam.report(d);
  else if (kind === 'audio') {
    const l = far?.receive(d);
    if (s.role === 'student' && l !== undefined) hearTeacher({ l, on: d.on });
  } else if (kind === 'cam') {
    s.peerCam = !!d;
    videos();
  } else if (s.role === 'student') {
    if (kind === 'note') studentNote(d);
    else if (kind === 'target') d.q > s.q && ask(d.notes, d.q, d.beats);
    else if (kind === 'rec') s.peerRec = !!d;
    else if (kind === 'replay') d === s.q && replay();
    else if (kind === 'voice') hearTeacher(d);
    else if (kind === 'state') {
      if (d.q !== s.q || String(d.notes) !== String(s.question.notes) || String(d.beats || '') !== String(s.question.beats || '')) {
        ask(d.notes, d.q, d.beats);
        if (s.question.unpack(d.at)) step(); // sayfa yenilendiyse kaldığı yerden
      }
      s.peerCam = d.cam;
      s.peerDecodes = d.vd;
      videos();
    }
  } else if (kind === 'pitch') feed.receive(d);
  else if (kind === 'tap' || kind === 'claps') {
    if (d.q !== s.q || !s.question.beats || (kind === 'tap' && d.a <= s.attempt)) return;
    if (kind === 'claps') s.attempt = d.a; // geç kalan ara paket sonucu silmesin
    s.question.follow(d.c, kind === 'claps');
    if (s.question.complete) step();
  }
  else if (kind === 'info') {
    s.micPeer = d.mic;
    s.peerCam = d.cam;
    s.peerDecodes = d.vd;
    videos();
    sendState();
    notices();
  }
}
const sendInfo = () => link?.send('info', { mic: s.micState, cam: s.camOn, vd: canDecode() });
const sendState = () => link?.send('state', { notes: s.question.notes, beats: s.question.beats, q: s.q, at: s.question.pack(), cam: s.camOn, vd: canDecode() });

/** Yeni soru. notes: kalından inceye; tek nota, akor ya da (soru kapatıldıysa) boş. beats: ritim kalıbı (ms) */
function ask(notes, q, beats) {
  s.q = q;
  s.attempt = 0;
  s.peerRec = false;
  clapper.stop();
  s.question = beats ? new Rhythm(beats) : new Question(notes);
  piano?.setTarget(notes);
  step();
}
function step() {
  const { question } = s;
  if (!question.held && !question.complete) listener.reset(question.notes[question.i] ?? null);
  if (question.complete) s.solvedAt = performance.now();
  stage.clear();
  $('again').disabled = $('skip').disabled = !question.open;
  $('replay').hidden = !question.beats;
  $('replay').disabled = !question.open;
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
let groupTimer;

/** Birlikte basılan notaları tek soruda toplar. */
function gather(n) {
  const now = performance.now();
  const together = group.length && now - groupAt < CHORD_MS && group.every((m) => pressed.has(m));
  pressed.add(n);
  group = together ? [...group, n] : [n];
  groupAt = now;
  clearTimeout(groupTimer);
  groupTimer = setTimeout(pose, CHORD_MS, group);
  const all = [...pressed];
  if (all.length > 1) setTimeout(() => all.length >= pressed.size && all.every((m) => pressed.has(m)) && pose(all), ROLL_MS);
}
function pose(notes) {
  const { question } = s;
  // Açık sorunun sesleri yeniden çalınıyorsa bu ipucudur; öğrencinin ilerlemesi dursun
  if (question.open && notes.every((n) => question.notes.includes(n))) return;
  give([...new Set(notes)].sort((a, b) => a - b).slice(0, MAX_VOICES));
}
function give(notes, beats) {
  stopRecording();
  ask(notes, s.q + 1, beats);
  link.send('target', { notes, beats, q: s.q }, { twice: true });
}
const teacherLift = (n) => pressed.delete(n);
$('skip').onclick = () => give([]);

// --- Öğretmen: alkışla ritim sorma
function stopRecording() {
  if (!s.rec) return;
  s.rec = null;
  link.send('rec', 0, { twice: true });
  hushFar(false);
  $('rhythm').textContent = 'Ritim sor';
  $('rhythm').setAttribute('aria-pressed', false);
}
function finishRecording() {
  const { beats } = s.rec;
  if (beats.length < 2) return stopRecording();
  give([], beats);
}
$('rhythm').onclick = () => {
  if (s.rec) return finishRecording();
  give([]);
  s.rec = new Recorder();
  link.send('rec', 1, { twice: true });
  hushFar(true); // öğrencinin hoparlörden gelen sesi kalıba karışmasın
  $('rhythm').textContent = 'Bitir';
  $('rhythm').setAttribute('aria-pressed', true);
};
const teacherClap = ({ t, p }) => s.rec?.clap(t, p);
const watchRecording = () => s.rec?.ended(ctx.currentTime * 1000) && finishRecording();
function hushFar(on) {
  $('voice').muted = on;
  far?.mute(on);
}
$('replay').onclick = () => {
  link.send('replay', s.q);
  clapper.play(s.question.beats);
};

// --- Öğrenci: alkışla cevap
let farClapAt = -Infinity;
function studentClap({ t, p }) {
  const { question } = s;
  if (!question.beats || !question.open || clapper.covers(t)) return;
  // Hoparlörden çıkan öğretmen alkışı mikrofona döndüyse sayma
  if (s.listen === 'speaker' && t - farClapAt > -20 && t - farClapAt < 300) return;
  if (question.ended) s.attempt = Date.now();
  question.clap(t, p);
  link.send('tap', { q: s.q, a: s.attempt, c: question.shown }, { fast: true });
}
function watchClaps() {
  const { question } = s;
  if (!question.beats || !question.open || !question.tick(ctx.currentTime * 1000 - 90)) return;
  link.send('claps', { q: s.q, a: s.attempt, c: question.shown }, { twice: true });
  if (question.complete) step();
}
const replay = () => s.question.beats && s.question.open && clapper.play(s.question.beats);

// --- Öğretmen: konuşurken ses dalgası öğrencide görünsün
const talk = new Talk();
let pianoUntil = 0;
let studentLoud = 0;
function teacherVoice() {
  const now = performance.now();
  if (down.size) pianoUntil = now + 500; // hoparlörden sızan piyano konuşma değildir
  const level = s.micOn && now > pianoUntil ? mic.level() : 0;
  // Öğrencinin hoparlörden çıkan sesi mikrofona sızarsa öğretmen konuşuyor sanılmasın
  studentLoud = Math.max(far?.level() ?? 0, studentLoud * 0.9);
  const talking = talk.push(now, level) && now > pianoUntil && level > studentLoud * 0.5;
  if (s.peer && link.direct && (talking || s.wasTalking)) link.send('voice', { l: +level.toFixed(4), on: talking ? 1 : 0 }, { fast: true });
  s.wasTalking = talking;
}
// Yedek hat: doğrudan bağlantı yokken konuşma aracı yoluyla gider
const spare = new VoiceSender((d) => link.send('audio', { ...d, on: s.wasTalking ? 1 : 0 }));
function relayVoice(pcm) {
  if (s.peer && !link.direct && s.micOn) spare.push(pcm);
  else spare.halt();
}

// --- Öğrenci: öğretmenin sesi
let talkSince = -Infinity;
let talkAt = -Infinity; // öğretmen konuşuyor (ekrana yazılır)
const voiced = { since: 0, at: -Infinity };
const recent = (at, now) => now - at < 400;
function hearTeacher({ l, on }) {
  const now = performance.now();
  stage.level('peer', now, l);
  if (!on) return;
  if (now - talkAt > 600) talkSince = now;
  talkAt = now;
}
/** Hoparlöre öğretmenden giden perdeler (son 600 ms) */
let farPitch = [];
function watchTeacher() {
  const now = performance.now();
  farPitch = farPitch.filter((p) => now - p.t < 600);
  if (now - talkAt > 600 || !s.question.open) return;
  const hz = far?.pitch();
  if (hz) farPitch.push({ t: now, midi: hzToMidi(hz) });
}
/**
 * Mikrofondaki ses öğretmenin şu an söylediği notanın hoparlörden dönüşü mü? Öğretmen yalnızca
 * konuşuyorsa ya da öğrenci ondan önce söylemeye başladıysa ölçüm sürer.
 */
const teacherSings = (now, midi) => voiced.since > talkSince - 200 && farPitch.some((p) => Math.abs(p.midi - midi) < 0.7);
$('again').onclick = () => {
  if (ctx.state !== 'running') ctx.resume();
  if (s.question.beats) return replay();
  const { notes } = s.question;
  gate.note(performance.now());
  notes.forEach((n) => synth.on(n, 0.8));
  setTimeout(() => notes.forEach((n) => synth.off(n)), 1600);
};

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
    gate.note(performance.now());
    synth.on(n, v / 100);
  } else synth.off(n);
}

// --- Öğrenci: mikrofon -> ekran + öğretmen
const batch = { p: [], t: 0 };
const gate = new Gate();
function studentFrame({ hz, rms }) {
  const now = performance.now();
  s.level = Math.max(rms, s.level * 0.85);
  stage.level('me', now, rms);
  s.playing = synth.audible;
  s.teacherTalks = recent(talkAt, now);
  if (hz) {
    if (now - voiced.at > 150) voiced.since = now;
    voiced.at = now;
  }
  // Soru yoksa ölçüm de yok. Hoparlörden mikrofona dönen nota ya da öğretmen sesi (kulaklık seçili
  // olsa bile) cevap sayılmaz; öğrencinin kendi sesi ise nota sürerken de ölçülür.
  const clear = gate.push(now, s.playing, hz > 0, rms) && !(hz && teacherSings(now, hzToMidi(hz)));
  if (!clear) {
    listener.cut();
    s.question.cut();
  }
  const midi = hz && clear && s.question.open && !s.question.beats ? hzToMidi(hz) : null;
  if (midi !== null) {
    listener.add(now, midi);
    if (s.question.add(now, midi)) step();
  }
  batch.p.push(midi === null ? 0 : Math.round(midi * 100));
  if (batch.p.length >= (link?.direct ? 2 : 5)) {
    link?.send('pitch', { t: Math.round(now), h: +((512 / ctx.sampleRate) * 1000).toFixed(2), p: batch.p, r: +s.level.toFixed(4), g: s.playing ? 1 : 0, x: [s.q, ...s.question.pack()] }, { fast: true });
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
    s.playing = !!g;
    stage.level('peer', now, r);
    if (x[0] === s.q && s.question.unpack(x.slice(1))) step();
    // Soru yolda kaybolduysa yeniden gönder
    if (x[0] < s.q && now - (this.resentAt || 0) > 1000) {
      this.resentAt = now;
      sendState();
    }
    if (!s.question.open || s.question.beats) return;
    p.forEach((c, i) => {
      if (!c) return;
      const at = (this.lastAt = Math.max(this.lastAt, t + offset - (p.length - 1 - i) * h));
      listener.add(at, c / 100);
    });
  },
};
feed.reset();

// ---------------------------------------------------------------- Ekran

let shown = {};
const put = (id, text) => {
  if (shown[id] !== text) $(id).textContent = shown[id] = text;
};
const studentTalk = new Talk();
function frame() {
  requestAnimationFrame(frame);
  const now = performance.now();
  const { question } = s;
  const teacher = s.role === 'teacher';
  const voice = listener.read(now);
  const singing = question.open && !question.beats && voice.mode === 'live';
  let mode = 'wave';
  let who = teacher ? 'peer' : 'me';
  let word;
  let sub = '';
  let side = 'none';
  let calm = true;
  let rhythm;
  const justSolved = question.complete && now - s.solvedAt < 2000;
  if (s.rec) {
    mode = 'rhythm';
    rhythm = { beats: s.rec.beats, live: true, top: 'Senin ritmin' };
    word = 'Ritmi alkışla';
    sub = rhythm.beats.length ? 'Durunca öğrenciye gider' : 'Dinliyorum';
  } else if (s.peerRec) {
    who = 'peer';
    word = 'Ritmi dinle';
    sub = 'Öğretmenin alkışlıyor';
  } else   if (!teacher && s.teacherTalks && !singing && !justSolved) {
    who = 'peer';
    word = 'Öğretmen konuşuyor';
  } else if (question.complete) {
    mode = 'done';
    side = '0';
    calm = false;
    word = 'Doğru!';
    sub = teacher ? 'Yeni soruyu çalabilirsin' : 'Yeni soruyu bekle';
  } else if (!question.open) {
    const talking = studentTalk.push(now, s.level);
    if (teacher) word = !s.peer ? (s.everMet ? 'Öğrenci bekleniyor' : 'Bir nota çalarak sesi deneyebilirsin') : talking ? 'Öğrenci konuşuyor' : 'Soru için nota ya da akor çal';
    else word = s.peer ? 'Yeni soruyu bekle' : 'Öğretmen bekleniyor';
  } else if (question.beats) {
    mode = 'rhythm';
    const at = clapper.at;
    rhythm = { beats: question.beats, claps: question.shown, result: question.result, at, top: 'Ritim', bottom: teacher ? 'Öğrenci' : 'Sen' };
    if (at !== null) word = 'Dinle';
    else if (!question.ended) word = teacher ? 'Öğrenci alkışlıyor' : 'Devam et';
    else if (question.result) {
      word = teacher ? 'Olmadı' : 'Tekrar dene';
      sub = rhythmAdvice(question.result);
    } else word = teacher ? 'Öğrencinin alkışı bekleniyor' : 'Şimdi sen alkışla';
  } else {
    mode = 'sing';
    const name = noteName(question.notes[question.i]);
    if (singing && question.early(voice.midi)) {
      word = `Önce ${name}`;
      sub = 'Kalından inceye, sırayla';
    } else if (question.held) {
      side = '0';
      calm = false;
      word = `${name} doğru`;
      sub = `Sıradaki: ${noteName(question.notes[question.i + 1])}`;
    } else if (singing) {
      [word, sub] = advice(voice.cents);
      side = Math.abs(voice.cents) <= TOLERANCE ? '0' : String(Math.sign(voice.cents));
      calm = false;
    } else if (s.playing) word = 'Dinle';
    else if (voice.mode === 'last') {
      const [was, fix] = advice(voice.cents);
      word = teacher ? was : 'Tekrar dene';
      sub = Math.abs(voice.cents) <= TOLERANCE ? 'Doğru yerdesin, biraz daha uzun tut' : teacher ? 'Tekrar deneyebilir' : `${was} kaldı. ${fix}`;
    } else {
      word = teacher ? 'Öğrencinin söylemesi bekleniyor' : question.i ? `Sıradaki: ${name}` : 'Şimdi sen söyle';
      if (!teacher && question.notes.length > 1 && !question.i) sub = 'Kalından inceye, sırayla';
    }
  }
  stage.draw(now, { mode, who, voice, note: question.notes[question.i], rhythm });
  put('word', word);
  put('amount', sub);
  steps();
  if (shown.side !== side) $('verdict').dataset.side = shown.side = side;
  if (shown.calm !== calm) $('word').classList.toggle('calm', (shown.calm = calm));
}

// Sorunun sesleri: doğru söylenen, sıradaki, bekleyen
function steps() {
  const { notes, i, done, complete } = s.question;
  const key = `${notes}|${i}|${done}|${complete}`;
  if (shown.steps === key) return;
  shown.steps = key;
  $('steps').hidden = !notes.length;
  $('steps').replaceChildren(...notes.map((n, k) => {
    const li = document.createElement('li');
    li.textContent = noteName(n) + (k < done ? ' ✓' : '');
    if (k < done) li.className = 'ok';
    else if (k === done) li.setAttribute('aria-current', 'step');
    return li;
  }));
}

/** Doğrudan bağlantı kurulamadı; ses aracı yoluyla gidiyor. */
const spareLine = () => !!s.peer && !!s.path && !s.path.direct && Date.now() - s.metAt > 13000;
function status() {
  const el = $('status');
  el.dataset.on = s.peer ? 1 : 0;
  let text;
  if (s.replaced) text = 'Bağlantı kapandı';
  else if (s.peer) text = s.role === 'teacher' ? `${s.peer.name || 'Öğrenci'} bağlı${spareLine() ? ' (yedek hat)' : ''}` : 'Bağlandın';
  else if (s.role === 'teacher') text = s.everMet ? 'Öğrencinin bağlantısı koptu' : 'Öğrenci bekleniyor';
  else text = s.everMet ? 'Yeniden bağlanıyor…' : 'Öğretmen aranıyor…';
  el.textContent = text + ' ';
}

function micState(state) {
  s.micState = state;
  if (s.role === 'student') sendInfo();
  else {
    const works = state === 'ok' || state === 'dead';
    $('rhythm').disabled = !works;
    if (!works) stopRecording();
  }
  notices();
}
function notices() {
  let text = '';
  let action = null;
  const bad = MIC_TEXT[s.micState];
  const badPeer = MIC_TEXT[s.micPeer];
  const lonely = s.role === 'student' && !s.peer && Date.now() - s.enteredAt > 20000;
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
    if (s.micState === 'dead') action = ['Mikrofon seç', () => devices.open()];
    else if (s.micState !== 'unsupported' && s.micState !== 'asking') action = ['Tekrar dene', () => { wake(); startMic(); }];
  } else if (badPeer) text = badPeer[1];
  else if (!s.peer && link && !link.online && Date.now() - s.enteredAt > 12000) text = 'İnternet bağlantısı yavaş ya da kapalı. Bağlanmaya çalışılıyor.';
  else if (lonely && !s.everMet) text = 'Öğretmenin henüz bu odada değil. Her dersin linki yenidir; bugünkü linki açtığından emin ol.';
  else if (s.camError) text = s.camError;
  const el = $('notice');
  el.hidden = !text;
  if (el.firstElementChild.textContent !== text) el.firstElementChild.textContent = text;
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

/** Kamerayı açar ya da kapatır. */
async function setCamera(on) {
  const btn = $('cam-btn');
  btn.disabled = true;
  s.camError = '';
  camera?.getTracks().forEach((t) => t.stop());
  camera = null;
  if (on) {
    try {
      const stream = (camera = await openCam());
      stream.getVideoTracks()[0].onended = () => stream === camera && setCamera(false).then(() => {
        s.camError = 'Kamera kapandı. Sağ üstten yeniden açabilirsin.';
        notices();
      });
    } catch (e) {
      s.camError = CAM_TEXT[reason(e)];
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
}
$('cam-btn').onclick = () => setCamera(!camera);

// Mikrofon, kamera, hoparlör seçimi; giriş ekranından, dersten ve çalışma ekranından açılır
const devices = new DevicePanel({
  level: () => (s.role ? mic.level() : solo ? solo.mic.level() : null),
  camOn: () => s.camOn,
  async changed(kind) {
    if (kind === 'out') return routeOutput(ctx, $('voice'), solo?.ctx);
    if (kind === 'mic') return s.role ? startMic() : solo?.startMic();
    if (kind === 'cam' && s.camOn) return setCamera(true);
  },
});
for (const b of document.querySelectorAll('.open-devices')) b.onclick = () => devices.open();

// ---------------------------------------------------------------- Tek başına çalışma

let solo = null;
function practice() {
  history.replaceState(null, '', '#calis');
  $('home').hidden = true;
  solo = new Solo({ store, pickDevice: () => devices.open() });
  keepAwake();
}
$('practice').onclick = practice;
if (params.has('calis')) {
  // Linkle gelindi: ses ancak bir dokunuşla açılabilir
  $('host').hidden = true;
  $('practice').className = 'primary';
}

function onMedia(tracks) {
  const of = (kind) => new MediaStream(tracks.filter((t) => t.kind === kind));
  $('remote').srcObject = of('video');
  $('voice').srcObject = of('audio');
  far?.watch(of('audio'));
  playVoice();
}
function playVoice() {
  $('voice').play().then(() => (s.silent = false), (e) => e.name === 'NotAllowedError' && (s.silent = true)).then(notices);
  $('remote').play().catch(() => {});
}
const spareCam = new VideoSender({
  video: $('self'),
  send: (d) => link.send('video', d, { fast: true }),
  active: () => s.camOn && !!s.peer && !link.direct,
  peerDecodes: () => !!s.peerDecodes,
});
const spareVideo = new VideoReceiver({ canvas: $('remote-spare'), reply: (d) => link.send('vfb', d, { fast: true }) });
function videos() {
  const spare = !link?.direct;
  $('remote').hidden = !s.peerCam || spare;
  $('remote-spare').hidden = !s.peerCam || !spare;
  $('self').hidden = !s.camOn;
  $('videos').hidden = !s.peerCam && !s.camOn;
  if (s.peerCam) $('remote').play().catch(() => {});
}

// Öğrenci: ders sırasında kulaklık takar ya da çıkarırsa
function phonesLabel() {
  const on = s.listen === 'headphones';
  $('phones').textContent = on ? 'Kulaklık var' : 'Kulaklık yok';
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
  if (!document.hidden && solo) {
    solo.wake();
    keepAwake();
  }
  if (document.hidden || !s.role) return;
  wake();
  keepAwake();
  if (s.micState === 'interrupted') startMic();
});
document.addEventListener('pointerdown', () => ctx && ctx.state !== 'running' && wake(), { capture: true });
addEventListener('pagehide', () => {
  if (s.role === 'teacher') lesson.save();
  link?.close();
});
addEventListener('pageshow', (e) => e.persisted && (s.role || solo) && location.reload());
