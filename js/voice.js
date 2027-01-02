// Yedek ses hattı. Ağ cihazdan cihaza bağlantıya izin vermiyorsa konuşma, notaların gittiği
// şifreli aracı yolundan taşınır: 16 kHz, IMA ADPCM (saniyede 8 KB, her tarayıcıda çalışır).

import { PitchDetector } from './pitch-worklet.js';

const STEPS = [7];
while (STEPS.length < 89) STEPS.push(Math.min(32767, Math.max(STEPS.at(-1) + 1, Math.round(7 * 1.1 ** STEPS.length))));
const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Kodlayıcı ve çözücünün ortak adımı; ikisi aynı yolu izlediği için ayrışmaz. */
function advance(st, code) {
  const step = STEPS[st.index];
  const diff = (((code & 7) * 2 + 1) * step) >> 3;
  st.value = clamp(st.value + (code & 8 ? -diff : diff), -32768, 32767);
  st.index = clamp(st.index + INDEX[code & 7], 0, 88);
  return st.value;
}

/** Int16Array -> metin. Her paket kendi başına çözülür; kaybolan paket sonrakini bozmaz. */
export function encode(pcm, st) {
  const out = new Uint8Array(3 + (pcm.length >> 1));
  out.set([st.value & 255, (st.value >> 8) & 255, st.index]);
  for (let i = 0; i < pcm.length; i++) {
    const d = pcm[i] - st.value;
    const code = Math.min(7, Math.floor((Math.abs(d) * 4) / STEPS[st.index])) | (d < 0 ? 8 : 0);
    advance(st, code);
    out[3 + (i >> 1)] |= i & 1 ? code << 4 : code;
  }
  return btoa(String.fromCharCode(...out));
}
export function decode(text) {
  const b = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const st = { value: ((b[0] | (b[1] << 8)) << 16) >> 16, index: Math.min(88, b[2]) };
  const pcm = new Int16Array((b.length - 3) * 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = advance(st, (b[3 + (i >> 1)] >> (i & 1 ? 4 : 0)) & 15);
  return pcm;
}
export const loudness = (pcm) => Math.sqrt(pcm.reduce((s, x) => s + x * x, 0) / pcm.length) / 32768;

const QUIET = 0.003;
const HANG = 8; // sustuktan sonra gönderilen parça (640 ms)

/** Mikrofon parçalarından gönderilecek paketleri çıkarır; sessizlikte hattı boş bırakır. */
export class VoiceSender {
  constructor(send) {
    this.send = send;
    this.st = { value: 0, index: 0 };
    this.left = 0;
    this.before = null; // kelimenin başı yutulmasın
  }
  push(pcm) {
    if (loudness(pcm) > QUIET) {
      if (!this.left && this.before) this.emit(this.before, false);
      this.left = HANG;
    } else if (this.left) this.left--;
    else return void (this.before = pcm);
    this.before = null;
    this.emit(pcm, !this.left);
  }
  emit(pcm, end) {
    this.send({ a: encode(pcm, this.st), z: end ? 1 : 0 });
  }
  /** Mikrofon kapandı ya da doğrudan bağlantıya geçildi */
  halt() {
    if (this.left) this.emit(new Int16Array(160), true);
    this.left = 0;
    this.before = null;
  }
}

const loaded = new WeakMap();
export const loadVoice = (ctx) => {
  if (!loaded.has(ctx)) loaded.set(ctx, ctx.audioWorklet.addModule(new URL('./voice-worklet.js', import.meta.url)));
  return loaded.get(ctx);
};
export const lowpass = (ctx) => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7000 });

/** Karşı tarafın sesi: yedek hattan geleni çalar ve hangi yoldan gelirse gelsin düzeyini ölçer. */
export class FarVoice {
  constructor(ctx) {
    this.ctx = ctx;
    this.meter = new AnalyserNode(ctx, { fftSize: 8192 });
    this.scratch = new Float32Array(8192);
    this.detector = new PitchDetector(ctx.sampleRate);
    loadVoice(ctx).then(() => {
      this.node = new AudioWorkletNode(ctx, 'play', { numberOfInputs: 0, outputChannelCount: [1] });
      const smooth = (this.smooth = lowpass(ctx));
      this.taps?.forEach((n) => smooth.connect(n));
      this.out = new GainNode(ctx, { gain: this.muted ? 0 : 1 });
      this.node.connect(smooth).connect(this.out).connect(ctx.destination);
      smooth.connect(this.meter);
    }).catch((e) => console.warn('yedek ses', e));
  }
  mute(on) {
    this.muted = on;
    if (this.out) this.out.gain.value = on ? 0 : 1;
  }
  /** Karşıdan gelen sesi başka bir düğümle de dinler (alkış algılama) */
  listenWith(node) {
    (this.taps ??= []).push(node);
    this.src?.connect(node);
    this.smooth?.connect(node);
  }
  /** Paketi çalar, ses düzeyini döndürür. */
  receive({ a, z }) {
    const pcm = decode(a);
    this.node?.port.postMessage({ pcm, end: !!z });
    return loudness(pcm);
  }
  /** Doğrudan bağlantının sesi <audio> ile çalınır; buraya yalnızca ölçüm için bağlanır. */
  watch(stream) {
    this.src?.disconnect();
    this.src = null;
    if (!stream.getAudioTracks().length) return;
    this.src = new MediaStreamAudioSourceNode(this.ctx, { mediaStream: stream });
    this.src.connect(this.meter);
    this.taps?.forEach((n) => this.src.connect(n));
  }
  level() {
    this.meter.getFloatTimeDomainData(this.scratch);
    return Math.sqrt(this.scratch.subarray(-2048).reduce((s, x) => s + x * x, 0) / 2048);
  }
  /** Şu an çalınan sesin perdesi (Hz) ya da 0 */
  pitch() {
    if (this.level() < 0.005) return 0;
    this.detector.push(this.scratch.subarray(-this.detector.N));
    return this.detector.detect();
  }
}
