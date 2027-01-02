// İki kişilik oda bağlantısı.
//  1) Taraflar birbirini herkese açık MQTT aracıları üzerinden bulur (içerik oda kodundan
//     türetilen anahtarla şifrelenir). Bu yol kurulur kurulmaz oda çalışmaya başlar.
//  2) Arka planda cihazdan cihaza WebRTC veri kanalı açılır ve trafik oraya geçer.
//     Görüşmenin sesi ve görüntüsü de aynı doğrudan bağlantıdan gider.
//  3) Ağ doğrudan bağlantıya izin vermiyorsa her şey aracı yoluyla sürer; konuşma da
//     sıkıştırılıp oradan gider (voice.js). Yalnızca görüntü bu yola sığmaz.

import { MqttLite } from './mqtt-lite.js';

// Akışlar (ses, görüntü, ölçüm) listede önce gelen ve iki tarafın da ulaştığı aracıdan gider.
// gap: akış paketleri arasındaki en kısa süre. EMQX saniyede ~10 paketten fazlasını sessizce atar.
const BROKERS = [
  { url: 'wss://broker.hivemq.com:8884/mqtt', gap: 40 },
  { url: 'wss://broker.emqx.io:8084/mqtt', gap: 135 },
  { url: 'wss://test.mosquitto.org:8081/mqtt', gap: 135 },
];
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const LOST_AFTER = 6000;
const STREAMS = ['pitch', 'audio', 'video', 'vfb', 'tap']; // sürekli akışlar; tek pakette toplanır

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // karışan 0/O, 1/I/L yok
export const newCode = () => {
  let s = '';
  while (s.length < 6) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 248) s += ALPHABET[b % 31];
  }
  return s;
};
export const cleanCode = (s) =>
  s.replace(/[ıi]/g, 'I').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
export const validCode = (s) => s.length === 6 && [...s].every((c) => ALPHABET.includes(c));

const rid = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

export class Link {
  /** on: { peer(info|null), message(kind, data), path({direct, ms}), media(tracks), full(), replaced() } */
  constructor({ code, role, name = '', on }) {
    Object.assign(this, { code, role, name, on });
    this.host = role === 'teacher';
    this.epoch = rid();
    this.id = sessionStorage.getItem('vm-id') || rid();
    sessionStorage.setItem('vm-id', this.id);
    this.born = Date.now();
    this.count = 0;
    this.seen = new Set();
    this.local = { audio: null, video: null }; // karşıya giden parçalar
    this.peer = null; // { epoch, id, name }
    this.lastRx = 0;
    this.rtt = 0;
    this.inbox = Promise.resolve();
    this.outbox = Promise.resolve();
    this.rtcQueue = Promise.resolve();
    this.earlyIce = []; // tekliften/yanıttan önce ulaşan adaylar
    this.start();
  }

  async start() {
    const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(this.code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 100000, salt: new TextEncoder().encode('vokal-monitor-1') }, raw, 384),
    );
    this.key = await crypto.subtle.importKey('raw', bits.slice(16), 'AES-GCM', false, ['encrypt', 'decrypt']);
    this.pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    this.pk = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw', this.pair.publicKey))));
    const base = 'vkm1/' + [...bits.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (this.dead) return;
    this.rxTopic = `${base}/${this.host ? 't' : 's'}`;
    this.txTopic = `${base}/${this.host ? 's' : 't'}`;
    this.brokers = BROKERS.map(({ url, gap }) => {
      const b = new MqttLite({
        url,
        topic: this.rxTopic,
        onReady: () => this.announce(),
        onMessage: (bytes) => (this.inbox = this.inbox.then(() => this.receive(bytes, b)).catch(() => {})),
      });
      b.gap = gap;
      return b;
    });
    this.timer = setInterval(() => this.tick(), 1000);
  }

  get online() {
    return !!this.brokers?.some((b) => b.ready);
  }
  get direct() {
    return this.fast?.readyState === 'open' && this.ctl?.readyState === 'open';
  }

  /**
   * Oda kodu kısadır; akışı kaydeden biri kodu deneyerek bulabilir. Ses, görüntü ve ölçüm bu yüzden
   * her bağlantıda yeniden üretilen ve hiç gönderilmeyen ortak bir anahtarla (ECDH) şifrelenir.
   */
  async agree(pk) {
    const theirs = await crypto.subtle.importKey('raw', Uint8Array.from(atob(pk), (c) => c.charCodeAt(0)), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, this.pair.privateKey, 256);
    return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', secret), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  announce() {
    if (this.host) {
      this.relay('host', { born: this.born }, { topic: this.rxTopic }); // aynı odayı açmış başka sekme varsa
      if (!this.peer) this.relay('here', {});
    } else if (!this.peer) this.hello();
  }
  hello() {
    this.relay('hello', { id: this.id, name: this.name, pk: this.pk });
  }

  tick() {
    if (this.peer && Date.now() - this.lastRx > LOST_AFTER) this.drop();
    if (this.peer) this.send('ping', Math.round(performance.now()), { fast: true });
    else if (!this.host) this.hello();
  }

  // --- gönderme ---
  /** fast: kaybolursa önemsiz; twice: iki kanaldan da gönder (alıcı yineleneni eler) */
  send(kind, data, { fast = false, twice = false } = {}) {
    if (!this.peer) return;
    if (this.direct) {
      const s = JSON.stringify({ k: kind, d: data });
      if ((fast || twice) && this.fast.bufferedAmount < 16384) this.fast.send(s);
      if (!fast || twice) this.ctl.send(s);
    } else if (STREAMS.includes(kind)) this.stream(kind, data);
    else this.relay(kind, data, { to: this.peer.epoch });
  }

  /** Akış parçalarını biriktirip aracının kaldıracağı sıklıkta tek paket olarak yollar. */
  stream(kind, data) {
    const b = this.streamBroker();
    if (!b) return;
    // Hat tıkanıyorsa önce görüntüden vazgeç
    if (kind === 'video' && b.ws.bufferedAmount > 12000) return;
    (this.mix ??= []).push([kind, data]);
    const flush = () => {
      clearTimeout(this.mixTimer);
      this.mixTimer = null;
      const mix = this.mix;
      this.mix = null;
      this.mixAt = performance.now();
      if (mix && this.peer) this.relay('mix', mix, { to: this.peer.epoch, via: this.streamBroker() });
    };
    const wait = (this.mixAt || 0) + b.gap - performance.now();
    if (wait <= 0) flush();
    else this.mixTimer ??= setTimeout(flush, wait);
  }
  streamBroker() {
    return this.brokers.find((b) => b.ready && Date.now() - (b.heardAt || 0) < 6000) || (this.firstBroker?.ready ? this.firstBroker : this.brokers.find((b) => b.ready));
  }

  relay(kind, data, { to, topic = this.txTopic, via } = {}) {
    const text = JSON.stringify({ e: this.epoch, n: this.count++, to, k: kind, d: data });
    this.outbox = this.outbox
      .then(async () => {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, via ? this.session : this.key, new TextEncoder().encode(text)));
        const out = new Uint8Array(12 + body.length);
        out.set(iv);
        out.set(body, 12);
        // Akış tek aracıdan; kalan her şey hepsinden (biri düşerse öbürü ulaştırır)
        for (const b of via ? [via] : this.brokers) b.publish(topic, out, !!via);
      })
      .catch(() => {});
  }

  // --- alma ---
  async receive(bytes, broker) {
    const open = (key) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    const plain = await open(this.key).catch(() => open(this.session));
    const { e, n, to, k, d } = JSON.parse(new TextDecoder().decode(plain));
    if (this.dead || e === this.epoch || (to && to !== this.epoch)) return;
    if (e === this.peer?.epoch) broker.heardAt = Date.now();
    const tag = `${e}:${n}`;
    if (this.seen.has(tag)) return;
    this.seen.add(tag);
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);

    if (k === 'host') {
      if (this.host && d.born > this.born) {
        this.on.replaced();
        this.close();
      } else if (this.host) this.relay('host', { born: this.born }, { topic: this.rxTopic, to: e });
      return;
    }
    if (k === 'here') {
      // Öğretmen (yeniden) geldi
      if (!this.host) {
        if (this.peer && this.peer.epoch !== e) this.drop();
        if (!this.peer) this.hello();
      }
      return;
    }
    if (k === 'hello') return this.host && this.admit(e, d, broker);
    if (k === 'full') return !this.peer && this.on.full();
    if (k === 'accept') {
      if (this.peer?.epoch === e) return;
      if (this.peer) this.drop();
      this.session = await this.agree(d.pk);
      this.firstBroker = broker;
      this.meet({ epoch: e });
      return;
    }
    if (e !== this.peer?.epoch) return;
    this.lastRx = Date.now();
    if (k === 'rtc') this.rtcQueue = this.rtcQueue.then(() => this.onSignal(d)).catch((err) => console.warn('rtc', err));
    else if (k === 'mix') for (const [kind, data] of d) this.dispatch(kind, data);
    else this.dispatch(k, d);
  }

  async admit(epoch, { id, name, pk }, broker) {
    if (this.peer?.epoch === epoch) return this.relay('accept', { pk: this.pk }, { to: epoch });
    if (this.peer && this.peer.id !== id) return this.relay('full', {}, { to: epoch });
    if (this.peer) this.drop();
    this.session = await this.agree(pk);
    this.firstBroker = broker;
    this.relay('accept', { pk: this.pk }, { to: epoch });
    this.meet({ epoch, id, name: String(name || '').slice(0, 30) });
    this.attempt = 0;
    this.offer();
  }

  meet(peer) {
    this.peer = peer;
    this.lastRx = Date.now();
    this.on.peer(peer);
    this.send('ping', Math.round(performance.now()), { fast: true });
  }

  drop() {
    this.peer = null;
    this.rtt = 0;
    this.closeRtc();
    this.on.peer(null);
  }

  dispatch(k, d) {
    this.lastRx = Date.now();
    if (k === 'ping') this.send('pong', d, { fast: true });
    else if (k === 'pong') {
      const r = performance.now() - d;
      this.rtt = this.rtt && this.wasDirect === this.direct ? this.rtt * 0.7 + r * 0.3 : r;
      this.wasDirect = this.direct;
      this.on.path({ direct: this.direct, ms: Math.max(1, Math.round(this.rtt / 2)) });
    } else if (k === 'bye') this.drop();
    else this.on.message(k, d);
  }

  // --- görüşme ---
  /** Parçayı değiştirir ya da (null) keser; yeniden pazarlık gerekmez. */
  setTrack(kind, track) {
    this.local[kind] = track;
    this.senderOf(kind)?.replaceTrack(track).catch((err) => console.warn(kind, err));
  }
  senderOf(kind) {
    return this.pc?.getTransceivers().find((t) => t.receiver.track.kind === kind)?.sender;
  }
  async attachMedia(pc) {
    for (const t of pc.getTransceivers()) {
      t.direction = 'sendrecv';
      await t.sender.replaceTrack(this.local[t.receiver.track.kind]);
    }
  }
  // Şan sesi için bol bit hızı; görüntü ise notaların önüne geçmeyecek kadar
  async tuneMedia() {
    for (const [kind, max] of [['audio', 128000], ['video', 600000]]) {
      try {
        const sender = this.senderOf(kind);
        const p = sender.getParameters();
        p.encodings[0].maxBitrate = max;
        if (kind === 'audio') p.encodings[0].priority = 'high';
        await sender.setParameters(p);
      } catch {} // desteklemeyen tarayıcı kendi varsayılanıyla sürer
    }
  }

  // --- WebRTC ---
  newPc(sid) {
    this.closeRtc();
    const pc = new RTCPeerConnection({ iceServers: ICE });
    this.pc = pc;
    this.sid = sid;
    this.fast = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    this.ctl = pc.createDataChannel('ctl', { negotiated: true, id: 2 });
    pc.ontrack = () => pc === this.pc && this.on.media(pc.getReceivers().map((r) => r.track));
    for (const ch of [this.fast, this.ctl]) {
      ch.onmessage = (e) => {
        if (pc !== this.pc || !this.peer) return;
        const { k, d } = JSON.parse(e.data);
        this.dispatch(k, d);
      };
      ch.onopen = () => {
        if (pc !== this.pc || !this.direct) return;
        this.attempt = 0;
        this.tuneMedia();
        this.send('ping', Math.round(performance.now()), { fast: true });
      };
      ch.onclose = () => pc === this.pc && this.rtcFailed();
    }
    pc.onicecandidate = (e) => e.candidate && pc === this.pc && this.peer && this.relay('rtc', { sid, ice: e.candidate.toJSON() }, { to: this.peer.epoch });
    pc.onconnectionstatechange = () => pc === this.pc && pc.connectionState === 'failed' && this.rtcFailed();
    return pc;
  }

  async offer() {
    try {
      const sid = rid();
      const pc = this.newPc(sid);
      this.giveUp = setTimeout(() => pc === this.pc && !this.direct && this.rtcFailed(), 20000);
      pc.addTransceiver('audio');
      pc.addTransceiver('video');
      await this.attachMedia(pc);
      await pc.setLocalDescription(await pc.createOffer());
      if (pc === this.pc && this.peer) this.relay('rtc', { sid, sdp: pc.localDescription.toJSON() }, { to: this.peer.epoch });
    } catch (err) {
      console.warn('rtc', err); // aracı yoluyla devam
    }
  }

  async onSignal({ sid, sdp, ice }) {
    if (sdp?.type === 'offer') {
      const pc = this.newPc(sid);
      await pc.setRemoteDescription(sdp);
      await this.flushIce(pc, sid);
      await this.attachMedia(pc);
      await pc.setLocalDescription(await pc.createAnswer());
      if (pc === this.pc && this.peer) this.relay('rtc', { sid, sdp: pc.localDescription.toJSON() }, { to: this.peer.epoch });
    } else if (sdp) {
      const pc = this.pc;
      if (!pc || sid !== this.sid) return;
      await pc.setRemoteDescription(sdp);
      await this.flushIce(pc, sid);
    } else if (ice) {
      if (this.pc?.remoteDescription && sid === this.sid) await this.pc.addIceCandidate(ice);
      else this.earlyIce = [...this.earlyIce.slice(-60), { sid, ice }];
    }
  }
  async flushIce(pc, sid) {
    const mine = this.earlyIce.filter((c) => c.sid === sid);
    this.earlyIce = [];
    for (const c of mine) await pc.addIceCandidate(c.ice);
  }

  rtcFailed() {
    this.closeRtc();
    if (!this.host || !this.peer) return;
    const wait = Math.min(60000, 2000 * 2 ** (this.attempt = (this.attempt || 0) + 1));
    this.again = setTimeout(() => this.peer && !this.direct && this.offer(), wait);
  }

  closeRtc() {
    clearTimeout(this.giveUp);
    clearTimeout(this.again);
    const pc = this.pc;
    this.pc = this.fast = this.ctl = null;
    pc?.close();
  }

  close() {
    if (this.dead) return;
    if (this.peer) {
      this.send('bye', 0, { twice: true });
      if (this.direct) this.relay('bye', 0, { to: this.peer.epoch });
    }
    this.dead = true;
    clearInterval(this.timer);
    setTimeout(() => {
      this.closeRtc();
      this.brokers?.forEach((b) => b.close());
    }, 150);
  }
}
