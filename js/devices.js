// Mikrofon, kamera ve hoparlör seçimi; izinlerin durumu. Seçim bu cihazda hatırlanır.

const $ = (id) => document.getElementById(id);
const KINDS = { mic: 'audioinput', cam: 'videoinput', out: 'audiooutput' };
const read = (k) => { try { return localStorage.getItem('vm-dev-' + k) || ''; } catch { return ''; } };
const write = (k, v) => { try { v ? localStorage.setItem('vm-dev-' + k, v) : localStorage.removeItem('vm-dev-' + k); } catch {} };

/** Seçilen cihazla açar; o cihaz takılı değilse ya da açılmıyorsa tarayıcının varsayılanıyla dener. */
async function open(kind, constraints) {
  const id = read(kind);
  const key = kind === 'mic' ? 'audio' : 'video';
  const get = (extra) => navigator.mediaDevices.getUserMedia({ [key]: { ...constraints, ...extra } });
  if (!id) return get();
  try {
    return await get({ deviceId: { exact: id }, facingMode: undefined });
  } catch (e) {
    if (reason(e) === 'blocked') throw e;
    return get();
  }
}
export const openMic = (constraints) => open('mic', constraints);
export const openCam = async () => {
  const size = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } };
  try {
    return await open('cam', { facingMode: 'user', ...size });
  } catch (e) {
    if (reason(e) === 'blocked' || reason(e) === 'system') throw e;
    return navigator.mediaDevices.getUserMedia({ video: true }); // bazı kameralar boyut isteğinde takılır
  }
};

/** getUserMedia hatasının sebebi */
export function reason(e) {
  if (/system/i.test(e.message || '') && e.name === 'NotAllowedError') return 'system';
  return { NotAllowedError: 'blocked', SecurityError: 'blocked', NotFoundError: 'missing', OverconstrainedError: 'missing' }[e.name] || 'busy';
}
const SYSTEM = 'Bilgisayarın tarayıcıya izin vermiyor. Mac’te Sistem Ayarları, Gizlilik ve Güvenlik bölümünden tarayıcıya izin verip tarayıcıyı yeniden aç.';
/** Sebep -> [kişinin kendisine, öğretmene] */
export const MIC_TEXT = {
  asking: ['Tarayıcı mikrofon izni istiyor. Açılan pencerede “İzin ver”e dokun.', 'Öğrencinin mikrofon iznini onaylaması bekleniyor.'],
  blocked: ['Mikrofon izni verilmedi. Adres çubuğundaki simgeden mikrofona izin ver; izin verince kendiliğinden açılır.', 'Öğrenci mikrofon izni vermedi.'],
  system: [SYSTEM, 'Öğrencinin bilgisayarı tarayıcıya mikrofon izni vermiyor.'],
  unsupported: ['Bu tarayıcı mikrofonu açamıyor. Linki Safari ya da Chrome’da aç.', 'Öğrencinin tarayıcısı mikrofonu açamıyor; linki Safari ya da Chrome’da açmalı.'],
  missing: ['Mikrofon bulunamadı. Bir mikrofon takıp tekrar dene.', 'Öğrencinin cihazında mikrofon bulunamadı.'],
  busy: ['Mikrofon açılamadı. Meet gibi başka bir uygulama açıksa kapatıp tekrar dene.', 'Öğrencinin mikrofonu açılamadı; Meet gibi başka bir uygulama açıksa kapatmalı.'],
  interrupted: ['Mikrofonu başka bir uygulama kullanıyor. Meet açıksa kapat.', 'Öğrencinin mikrofonunu başka bir uygulama kullanıyor; Meet açıksa kapatmalı.'],
  dead: ['Bu mikrofondan hiç ses gelmiyor. Başka bir mikrofon seç.', 'Öğrencinin mikrofonundan hiç ses gelmiyor; ayarlardan başka mikrofon seçmeli.'],
};
export const CAM_TEXT = {
  blocked: 'Kamera izni verilmedi. Adres çubuğundaki simgeden kameraya izin ver.',
  system: SYSTEM,
  missing: 'Kamera bulunamadı.',
  busy: 'Kamera açılamadı. Meet gibi kamerayı kullanan uygulamaları kapat ya da ayarlardan başka kamera seç.',
};

/** Adres çubuğundan izin verildiğinde haber verir; sayfayı yenilemek gerekmesin. */
export function onGranted(name, fn) {
  navigator.permissions?.query({ name }).then((p) => p.addEventListener('change', () => p.state === 'granted' && fn()), () => {});
}

export const canPickOutput = () => 'setSinkId' in (window.AudioContext?.prototype || {});
/** Sesi seçilen hoparlöre yönlendirir. */
export async function routeOutput(...targets) {
  if (!canPickOutput()) return;
  for (const t of targets) await t?.setSinkId?.(read('out')).catch(() => t.setSinkId('').catch(() => {}));
}

/**
 * Ayar penceresi. host: { level(): açık mikrofonun düzeyi ya da null, camOn(): kamera yayında mı,
 * changed(kind): seçim değişti }
 */
export class DevicePanel {
  constructor(host) {
    this.host = host;
    this.el = $('devices');
    for (const k of Object.keys(KINDS)) $('dev-' + k).onchange = (e) => this.pick(k, e.target.value);
    $('dev-close').onclick = () => this.el.close();
    $('dev-try').onclick = () => this.preview();
    this.el.addEventListener('close', () => this.stop());
    this.el.addEventListener('click', (e) => e.target === this.el && this.el.close());
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.el.open && this.list());
  }
  async open() {
    if (this.el.open) return;
    this.el.showModal();
    this.say('');
    $('dev-out-row').hidden = !canPickOutput();
    await this.list();
    await this.listen();
    this.list(); // cihaz adları ancak izinden sonra görünür
    this.timer = setInterval(() => this.meter(), 60);
  }
  say(text) {
    $('dev-note').textContent = text;
    $('dev-note').hidden = !text;
  }
  async list() {
    const all = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) || [];
    for (const [k, kind] of Object.entries(KINDS)) {
      const found = all.filter((d) => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId));
      const chosen = found.some((d) => d.deviceId === read(k)) ? read(k) : '';
      const name = { mic: 'Mikrofon', cam: 'Kamera', out: 'Hoparlör' }[k];
      $('dev-' + k).replaceChildren(new Option('Otomatik', '', true, !chosen), ...found.map((d, i) => new Option(d.label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '') || `${name} ${i + 1}`, d.deviceId, false, d.deviceId === chosen)));
    }
  }
  async pick(kind, id) {
    write(kind, id);
    this.say('');
    await this.host.changed(kind);
    if (kind === 'mic') await this.listen();
    if (kind === 'cam' && (this.cam || !this.host.camOn())) await this.preview();
  }
  /** Ders ya da çalışma açık değilse mikrofonu yalnızca deneme için açar. */
  async listen() {
    this.mic?.getTracks().forEach((t) => t.stop());
    this.mic = null;
    if (this.host.level() !== null) return;
    try {
      const stream = await openMic({ noiseSuppression: false });
      if (!this.el.open) return stream.getTracks().forEach((t) => t.stop());
      this.mic = stream;
      this.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      this.ctx.resume();
      this.an = new AnalyserNode(this.ctx, { fftSize: 2048 });
      new MediaStreamAudioSourceNode(this.ctx, { mediaStream: stream }).connect(this.an);
    } catch (e) {
      this.say((MIC_TEXT[navigator.mediaDevices ? reason(e) : 'unsupported'] || MIC_TEXT.busy)[0]);
    }
  }
  meter() {
    let l = this.host.level();
    if (l === null && this.mic) {
      const x = (this.buf ??= new Float32Array(2048));
      this.an.getFloatTimeDomainData(x);
      l = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / 2048);
    }
    this.shown = Math.max(l || 0, (this.shown || 0) * 0.85);
    $('dev-level').style.width = `${Math.min(100, Math.max(0, ((20 * Math.log10(this.shown + 1e-6) + 60) / 50) * 100))}%`;
  }
  async preview() {
    const v = $('dev-video');
    this.cam?.getTracks().forEach((t) => t.stop());
    this.cam = null;
    try {
      const stream = await openCam();
      if (!this.el.open) return stream.getTracks().forEach((t) => t.stop());
      this.cam = v.srcObject = stream;
      this.say('');
    } catch (e) {
      this.say(CAM_TEXT[reason(e)]);
    }
    v.hidden = !this.cam;
    $('dev-try').hidden = !!this.cam;
    this.list();
  }
  stop() {
    clearInterval(this.timer);
    for (const s of [this.mic, this.cam]) s?.getTracks().forEach((t) => t.stop());
    this.mic = this.cam = $('dev-video').srcObject = null;
    this.ctx?.close();
    this.ctx = null;
    $('dev-video').hidden = true;
    $('dev-try').hidden = false;
  }
}
