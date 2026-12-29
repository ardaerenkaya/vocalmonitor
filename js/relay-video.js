// Yedek görüntü hattı. Doğrudan bağlantı kurulamadığında kamera, küçük ve düşük bit hızlı bir
// akış olarak şifreli aracı yolundan gider (WebCodecs; desteklemeyen cihazda JPEG kareleri).
// Hat tıkanırsa önce görüntü küçülür; notalar ve konuşma hep önceliklidir.

const FPS = 12;
const LONG_SIDE = 320;
const RATES = [50_000, 110_000, 200_000];
const KEY_MS = 5000;

const toText = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const canDecode = () => typeof VideoDecoder !== 'undefined';

export class VideoSender {
  /** active(): şu an gönderilmeli mi; peerDecodes(): karşı taraf akışı çözebiliyor mu */
  constructor({ video, send, active, peerDecodes }) {
    Object.assign(this, { video, send, active, peerDecodes });
    this.canvas = document.createElement('canvas');
    this.g = this.canvas.getContext('2d', { alpha: false });
    this.level = 1;
    this.n = 0;
    this.tick = 0;
    setInterval(() => this.frame().catch((e) => this.fail(e)), 1000 / FPS);
  }
  fail(e) {
    console.warn('yedek görüntü', e);
    this.close();
    this.plain = true;
  }
  close() {
    if (this.enc?.state !== 'closed') this.enc?.close();
    this.enc = null;
  }
  async frame() {
    if (!this.active()) return this.close();
    const { videoWidth: vw, videoHeight: vh } = this.video;
    const now = performance.now();
    if (!vw || this.busy || now < this.pausedUntil) return;
    this.tick++;
    const k = Math.min(1, LONG_SIDE / Math.max(vw, vh));
    const w = Math.round((vw * k) / 16) * 16;
    const h = Math.round((vh * k) / 16) * 16;
    const resized = w !== this.canvas.width || h !== this.canvas.height;
    if (resized) Object.assign(this.canvas, { width: w, height: h });
    this.busy = true;
    try {
      if (this.plain || typeof VideoEncoder === 'undefined' || !this.peerDecodes()) return await this.still(w, h);
      if (!this.enc || resized) await this.open(w, h);
      if (!this.enc) return;
      if (this.enc.encodeQueueSize > 2) return;
      this.g.drawImage(this.video, 0, 0, w, h);
      const f = new VideoFrame(this.canvas, { timestamp: Math.round(now * 1000) });
      const key = this.needKey || now - this.keyAt > KEY_MS;
      if (key) {
        this.keyAt = now;
        this.needKey = false;
      }
      this.enc.encode(f, { keyFrame: key });
      f.close();
    } finally {
      this.busy = false;
    }
  }
  async open(width, height) {
    this.close();
    const base = { width, height, bitrate: RATES[this.level], framerate: FPS, latencyMode: 'realtime' };
    for (const c of [{ codec: 'vp8' }, { codec: 'avc1.42E01F', avc: { format: 'annexb' } }]) {
      const config = { ...base, ...c };
      const ok = await VideoEncoder.isConfigSupported(config).then((r) => r.supported, () => false);
      if (!ok) continue;
      const enc = new VideoEncoder({
        output: (chunk) => {
          if (enc !== this.enc) return;
          const b = new Uint8Array(chunk.byteLength);
          chunk.copyTo(b);
          this.send({ v: toText(b), k: chunk.type === 'key' ? 1 : 0, c: c.codec, w: width, h: height, n: this.n++, t: Math.round(chunk.timestamp / 1000) });
        },
        error: (e) => enc === this.enc && this.fail(e),
      });
      enc.configure(config);
      this.enc = enc;
      this.needKey = true;
      return;
    }
    this.plain = true;
  }
  async still(w, h) {
    if (this.tick % 3) return;
    this.g.drawImage(this.video, 0, 0, w, h);
    const blob = await new Promise((ok) => this.canvas.toBlob(ok, 'image/jpeg', this.level ? 0.45 : 0.25));
    if (blob) this.send({ j: toText(new Uint8Array(await blob.arrayBuffer())), n: this.n++, t: Math.round(performance.now()) });
  }
  /** Karşı taraftan saniyelik geri bildirim: gecikme birikiyorsa bit hızını düşür. */
  report({ key, lag }) {
    const now = performance.now();
    if (key) this.needKey = true;
    if (lag === undefined) return;
    if (lag > 1500) this.pausedUntil = now + 800;
    const next = lag > 450 ? this.level - 1 : lag < 200 && now - (this.changedAt || 0) > 8000 ? this.level + 1 : this.level;
    if (next === this.level || !RATES[next]) return;
    this.level = next;
    this.changedAt = now;
    this.close();
  }
}

export class VideoReceiver {
  constructor({ canvas, reply }) {
    Object.assign(this, { canvas, reply });
    this.g = canvas.getContext('2d', { alpha: false });
    this.delays = [];
    this.reset();
  }
  reset() {
    if (this.dec && this.dec.state !== 'closed') this.dec.close();
    this.dec = null;
    this.config = '';
    this.last = -1;
    this.delays = [];
  }
  async receive(d) {
    this.pace(d.t);
    if (d.j) {
      const img = await createImageBitmap(new Blob([toBytes(d.j)], { type: 'image/jpeg' }));
      this.paint(img, img.width, img.height);
      return img.close();
    }
    const missed = d.n !== this.last + 1;
    if (!d.k && (missed || !this.dec)) {
      this.last = -1; // yeni ana kareye kadar bekle; bozuk görüntü gösterme
      return this.askKey();
    }
    this.last = d.n;
    if (d.k) {
      const config = `${d.c}/${d.w}/${d.h}`;
      if (!this.dec || this.dec.state === 'closed' || config !== this.config) {
        if (this.dec && this.dec.state !== 'closed') this.dec.close();
        const dec = new VideoDecoder({
          output: (f) => {
            this.paint(f, f.displayWidth, f.displayHeight);
            f.close();
          },
          error: () => {
            if (dec !== this.dec) return;
            this.dec = null;
            this.askKey();
          },
        });
        dec.configure({ codec: d.c, codedWidth: d.w, codedHeight: d.h, optimizeForLatency: true });
        this.dec = dec;
        this.config = config;
      }
    }
    this.dec.decode(new EncodedVideoChunk({ type: d.k ? 'key' : 'delta', timestamp: d.t * 1000, data: toBytes(d.v) }));
  }
  paint(img, w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h });
    this.g.drawImage(img, 0, 0, w, h);
  }
  askKey() {
    const now = performance.now();
    if (now - (this.askedAt || 0) < 700) return;
    this.askedAt = now;
    this.reply({ key: 1 });
  }
  /** Saatler farklı olduğundan mutlak değil, en iyi duruma göre artan gecikme ölçülür. */
  pace(t) {
    const now = performance.now();
    this.delays.push({ now, d: now - t });
    while (this.delays[0].now < now - 15000) this.delays.shift();
    if (now - (this.toldAt || 0) < 1000) return;
    this.toldAt = now;
    const fresh = this.delays.filter((x) => x.now > now - 1000).map((x) => x.d).sort((a, b) => a - b);
    this.reply({ lag: Math.round(fresh[fresh.length >> 1] - Math.min(...this.delays.map((x) => x.d))) });
  }
}
