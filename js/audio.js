// Nota sesi (gerçek piyano kaydı, cihazda çalınır; ağdan ses taşınmaz) ve mikrofon girişi.

import { loadVoice, lowpass } from './voice.js';

const LOW = 36;
const HIGH = 96;
const STEP = 3; // kayıtlar üç yarım seste bir; aradakiler en fazla bir yarım ses kaydırılır
const RELEASE = 0.1;

const files = new Map(); // kök nota -> Promise<ArrayBuffer>
/** Şan aralığından başlayarak sırayla indirir. */
export function preloadPiano() {
  const roots = [];
  for (let m = LOW; m <= HIGH; m += STEP) roots.push(m);
  roots.sort((a, b) => Math.abs(a - 63) - Math.abs(b - 63));
  const get = async (m) => {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(new URL(`../piano/${m}.mp3`, import.meta.url));
        if (!r.ok) throw new Error(r.status);
        return await r.arrayBuffer();
      } catch (e) {
        if (i === 4) throw e;
        await new Promise((ok) => setTimeout(ok, 800 * 2 ** i));
      }
    }
  };
  for (const m of roots) files.set(m, get(m));
}

export class PianoSound {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = new GainNode(ctx, { gain: 0.9 });
    this.out.connect(ctx.destination);
    this.tones = new Map(); // kök nota -> {buffer, offset}
    this.voices = new Map();
    this.quietAt = 0;
    for (const [m, file] of files) file.then((f) => ctx.decodeAudioData(f)).then((b) => this.tones.set(m, { buffer: b, offset: onset(b) }), (e) => console.warn('piyano', m, e));
  }
  on(midi, vel = 0.8) {
    this.off(midi);
    let root = null;
    for (const m of this.tones.keys()) if (root === null || Math.abs(m - midi) < Math.abs(root - midi)) root = m;
    if (root === null) {
      // Kayıtlar henüz inmedi; nota karşı cihazdan yine de duyuluyor olabilir
      this.quietAt = performance.now() + 1500;
      return;
    }
    const { buffer, offset } = this.tones.get(root);
    const src = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: 2 ** ((midi - root) / 12) });
    const g = new GainNode(this.ctx, { gain: 0.12 + 0.88 * vel ** 1.4 });
    // Akorda toplam ses patlamasın: ses sayısı arttıkça hepsi biraz kısılır
    this.out.gain.setTargetAtTime(0.9 / (1 + 0.35 * this.voices.size), this.ctx.currentTime, 0.004);
    src.connect(g).connect(this.out);
    src.start(0, offset);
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

// MP3 çözücüler başa birkaç on ms sessizlik ekleyebilir; tuşa basınca ses hemen gelsin.
function onset(buffer) {
  const x = buffer.getChannelData(0);
  const n = Math.min(x.length, buffer.sampleRate);
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(x[i]));
  let i = 0;
  while (i < n && Math.abs(x[i]) < peak * 0.03) i++;
  return Math.max(0, i / buffer.sampleRate - 0.001);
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
 * onVoice(Int16Array): yedek ses hattı için 80 ms'lik parçalar;
 * onState('ok'|'blocked'|'unsupported'|'missing'|'busy'|'interrupted')
 */
export class Mic {
  constructor(ctx, { onFrame, onTrack, onState, onVoice }) {
    Object.assign(this, { ctx, onFrame, onTrack, onState, onVoice });
  }
  /** echo: hoparlör kullanılıyorsa yankı bastırma gerekir; kulaklıkta ses hiç işlenmez. */
  async start({ echo, gain }) {
    this.opts = { echo, gain };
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
      await loadVoice(this.ctx);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      if (run !== this.run) return;
      return this.onState({ NotAllowedError: 'blocked', SecurityError: 'blocked', NotFoundError: 'missing' }[e.name] || 'busy');
    }
    if (run !== this.run) return stream.getTracks().forEach((t) => t.stop());
    this.stream = stream;
    const [track] = stream.getAudioTracks();
    this.src = new MediaStreamAudioSourceNode(this.ctx, { mediaStream: stream });
    this.meter = new AnalyserNode(this.ctx, { fftSize: 2048 });
    this.src.connect(this.meter);
    if (this.onFrame) {
      try {
        track.contentHint = 'music'; // konuşma değil müzik gibi kodla
      } catch {}
      this.node = new AudioWorkletNode(this.ctx, 'pitch', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      this.node.port.onmessage = (e) => this.onFrame(e.data);
      // Sessiz çıkış: bazı tarayıcılar bağlanmamış düğümü çalıştırmaz
      this.src.connect(this.node).connect(new GainNode(this.ctx, { gain: 0 })).connect(this.ctx.destination);
      this.tapFrom(this.src);
      this.onTrack(track);
    } else {
      this.fader = new GainNode(this.ctx);
      const out = new MediaStreamAudioDestinationNode(this.ctx, { channelCount: 1 });
      this.src.connect(this.fader).connect(out);
      this.tapFrom(this.fader);
      this.onTrack(out.stream.getAudioTracks()[0]);
    }
    track.onmute = () => this.onState('interrupted');
    track.onunmute = () => this.onState('ok');
    track.onended = () => this.start(this.opts); // kulaklık çıkarıldı: kalan mikrofonla sür
    this.onState(track.muted ? 'interrupted' : 'ok');
  }
  tapFrom(node) {
    this.tap = new AudioWorkletNode(this.ctx, 'tap', { channelCount: 1, channelCountMode: 'explicit' });
    this.tap.port.onmessage = (e) => this.onVoice(e.data);
    node.connect(lowpass(this.ctx)).connect(lowpass(this.ctx)).connect(this.tap).connect(new GainNode(this.ctx, { gain: 0 })).connect(this.ctx.destination);
  }
  /** Öğretmen nota çalarken mikrofonunu kıs: piyano öğrenciye bir de mikrofondan, gecikmeli gitmesin. */
  duck(on) {
    this.fader?.gain.setTargetAtTime(on ? 0.2 : 1, this.ctx.currentTime + (on ? 0 : 0.25), on ? 0.005 : 0.08);
  }
  /** Şu anki ses düzeyi (rms) */
  level() {
    if (!this.src) return 0;
    this.meter.getFloatTimeDomainData((this.scratch ??= new Float32Array(2048)));
    return Math.sqrt(this.scratch.reduce((s, x) => s + x * x, 0) / 2048);
  }
  stop() {
    this.run = null;
    this.src?.disconnect();
    this.node?.disconnect();
    if (this.tap) this.tap.port.onmessage = null;
    this.tap?.disconnect();
    this.stream?.getTracks().forEach((t) => {
      t.onmute = t.onunmute = t.onended = null;
      t.stop();
    });
    this.src = this.node = this.tap = this.fader = this.stream = null;
  }
}
