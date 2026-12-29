// Nota sesi (cihazda üretilir, ağdan ses taşınmaz) ve mikrofon girişi.

const LOW = 24;
const HIGH = 108;
const STEP = 4;
const LENGTH = 7; // sn
const RELEASE = 0.09;

/** Piyano benzeri ton: perdesi kesin, temelde harmonik, iki aşamalı sönüm. */
export function renderTone(sr, midi) {
  const f0 = 440 * 2 ** ((midi - 69) / 12);
  const n = Math.round(sr * LENGTH);
  const out = new Float32Array(n);
  const count = Math.min(16, Math.floor(Math.min(9000, sr * 0.45) / f0));
  for (let k = 1; k <= count; k++) {
    const w = (2 * Math.PI * f0 * k) / sr;
    const strike = Math.abs(Math.sin((Math.PI * k) / 7.7)); // çekiç konumu
    const amp = ((0.25 + strike) / k ** 1.25) * Math.exp((-k * f0) / 5200);
    const speed = (0.55 + f0 / 900) * (1 + 0.42 * (k - 1));
    const fastD = Math.exp((-speed * 3.2) / sr);
    const slowD = Math.exp((-speed * 0.62) / sr);
    let a = amp * 0.6;
    let b = amp * 0.4;
    // Yinelemeli sinüs: Math.sin çağırmadan
    const c = 2 * Math.cos(w);
    let y1 = Math.sin(k * 1.3 - w);
    let y2 = Math.sin(k * 1.3 - 2 * w);
    for (let i = 0; i < n; i++) {
      const y = c * y1 - y2;
      y2 = y1;
      y1 = y;
      out[i] += y * (a + b);
      a *= fastD;
      b *= slowD;
    }
  }
  const attack = Math.round(sr * 0.003);
  const tail = Math.round(sr * 0.4);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    if (i < attack) out[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / attack);
    if (i > n - tail) out[i] *= (n - i) / tail;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < n; i++) out[i] /= peak;
  return out;
}

export class Synth {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = new GainNode(ctx, { gain: 0.6 });
    this.out.connect(ctx.destination);
    this.tones = new Map();
    this.voices = new Map();
    this.quietAt = 0;
    // Önce şan aralığı, sonra uçlar; arayüzü kilitlemeden
    const roots = [];
    for (let m = LOW; m <= HIGH; m += STEP) roots.push(m);
    roots.sort((a, b) => Math.abs(a - 64) - Math.abs(b - 64));
    const next = () => {
      const m = roots.shift();
      if (m == null) return;
      this.tone(m);
      setTimeout(next, 5);
    };
    next();
  }
  tone(root) {
    let buf = this.tones.get(root);
    if (!buf) {
      const data = renderTone(this.ctx.sampleRate, root);
      buf = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      buf.copyToChannel(data, 0);
      this.tones.set(root, buf);
    }
    return buf;
  }
  on(midi, vel = 0.8) {
    this.off(midi);
    const root = Math.min(HIGH, Math.max(LOW, LOW + Math.round((midi - LOW) / STEP) * STEP));
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.tone(root), playbackRate: 2 ** ((midi - root) / 12) });
    const g = new GainNode(this.ctx, { gain: 0.15 + 0.6 * vel });
    src.connect(g).connect(this.out);
    src.start();
    const v = { src, g };
    this.voices.set(midi, v);
    src.onended = () => {
      if (this.voices.get(midi) === v) {
        this.voices.delete(midi);
        this.quietAt = performance.now();
      }
    };
  }
  off(midi) {
    const v = this.voices.get(midi);
    if (!v) return;
    this.voices.delete(midi);
    const t = this.ctx.currentTime;
    v.g.gain.setTargetAtTime(0, t, RELEASE);
    v.src.stop(t + RELEASE * 7);
    this.quietAt = performance.now() + RELEASE * 5000;
  }
  allOff() {
    for (const m of [...this.voices.keys()]) this.off(m);
  }
  /** Hoparlörden hâlâ nota duyuluyor mu? */
  get audible() {
    return this.voices.size > 0 || performance.now() < this.quietAt;
  }
}

/** Kullanıcı dokunuşu içinde çağrılmalı. */
export function openAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
  } catch {}
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  ctx.resume();
  return ctx;
}

/**
 * Mikrofon. onTrack: karşıya gidecek ses; onFrame({hz, rms}): perde ölçümü (yalnızca öğrencide);
 * onState('ok'|'blocked'|'unsupported'|'missing'|'busy'|'interrupted')
 */
export class Mic {
  constructor(ctx, { onFrame, onTrack, onState }) {
    Object.assign(this, { ctx, onFrame, onTrack, onState });
  }
  /** echo: hoparlör kullanılıyorsa yankı bastırma gerekir; kulaklıkta ses hiç işlenmez. */
  async start({ echo, gain }) {
    this.stop();
    const run = (this.run = {});
    if (!navigator.mediaDevices?.getUserMedia || !this.ctx.audioWorklet) return this.onState('unsupported');
    let stream;
    try {
      // Gürültü bastırma uzun tutulan notaları "gürültü" sanıp kısar; hep kapalı.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: echo, noiseSuppression: false, autoGainControl: gain, channelCount: 1 },
      });
      if (this.onFrame && !this.loaded) await this.ctx.audioWorklet.addModule(new URL('./pitch-worklet.js', import.meta.url));
      this.loaded = true;
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      if (run !== this.run) return;
      return this.onState({ NotAllowedError: 'blocked', SecurityError: 'blocked', NotFoundError: 'missing' }[e.name] || 'busy');
    }
    if (run !== this.run) return stream.getTracks().forEach((t) => t.stop());
    this.stream = stream;
    const [track] = stream.getAudioTracks();
    this.src = new MediaStreamAudioSourceNode(this.ctx, { mediaStream: stream });
    if (this.onFrame) {
      try {
        track.contentHint = 'music'; // konuşma değil müzik gibi kodla
      } catch {}
      this.node = new AudioWorkletNode(this.ctx, 'pitch', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      this.node.port.onmessage = (e) => this.onFrame(e.data);
      // Sessiz çıkış: bazı tarayıcılar bağlanmamış düğümü çalıştırmaz
      this.src.connect(this.node).connect(new GainNode(this.ctx, { gain: 0 })).connect(this.ctx.destination);
      this.onTrack(track);
    } else {
      this.fader = new GainNode(this.ctx);
      const out = new MediaStreamAudioDestinationNode(this.ctx, { channelCount: 1 });
      this.src.connect(this.fader).connect(out);
      this.onTrack(out.stream.getAudioTracks()[0]);
    }
    track.onmute = () => this.onState('interrupted');
    track.onunmute = () => this.onState('ok');
    track.onended = () => this.onState('interrupted');
    this.onState(track.muted ? 'interrupted' : 'ok');
  }
  /** Öğretmen nota çalarken mikrofonunu kıs: piyano öğrenciye bir de mikrofondan, gecikmeli gitmesin. */
  duck(on) {
    this.fader?.gain.setTargetAtTime(on ? 0.2 : 1, this.ctx.currentTime + (on ? 0 : 0.25), on ? 0.005 : 0.08);
  }
  stop() {
    this.run = null;
    this.src?.disconnect();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => {
      t.onmute = t.onunmute = t.onended = null;
      t.stop();
    });
    this.src = this.node = this.fader = this.stream = null;
  }
}
