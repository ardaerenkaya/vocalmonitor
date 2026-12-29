// Asgari MQTT 3.1.1 istemcisi (WebSocket, yalnızca QoS 0). Kopunca kendiliğinden yeniden bağlanır.

const enc = new TextEncoder();
const dec = new TextDecoder();
const KEEPALIVE = 30;

const str = (s) => {
  const b = enc.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
};

function packet(type, head, payload = new Uint8Array(0)) {
  let len = head.length + payload.length;
  const size = [];
  do {
    let b = len % 128;
    len = Math.floor(len / 128);
    if (len) b |= 128;
    size.push(b);
  } while (len);
  const out = new Uint8Array(1 + size.length + head.length + payload.length);
  out.set([type, ...size, ...head]);
  out.set(payload, 1 + size.length + head.length);
  return out;
}

export class MqttLite {
  constructor({ url, topic, onReady, onMessage }) {
    Object.assign(this, { url, topic, onReady, onMessage });
    this.ready = false;
    this.closed = false;
    this.retry = 1000;
    this.open();
  }

  open() {
    if (this.closed) return;
    let ws;
    try {
      ws = new WebSocket(this.url, 'mqtt');
    } catch {
      return;
    }
    this.ws = ws;
    this.buf = new Uint8Array(0);
    ws.binaryType = 'arraybuffer';
    const giveUp = setTimeout(() => !this.ready && ws.close(), 10000);
    ws.onopen = () => {
      const id = 'vm' + crypto.getRandomValues(new Uint32Array(2)).join('').slice(0, 18);
      ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, KEEPALIVE, ...str(id)]));
    };
    ws.onmessage = (e) => this.feed(new Uint8Array(e.data));
    ws.onclose = () => {
      clearTimeout(giveUp);
      clearInterval(this.pinger);
      if (ws !== this.ws) return;
      this.ready = false;
      if (this.closed) return;
      setTimeout(() => this.open(), this.retry);
      this.retry = Math.min(this.retry * 2, 30000);
    };
  }

  feed(chunk) {
    const joined = new Uint8Array(this.buf.length + chunk.length);
    joined.set(this.buf);
    joined.set(chunk, this.buf.length);
    this.buf = joined;
    for (;;) {
      const b = this.buf;
      let len = 0;
      let mul = 1;
      let i = 1;
      for (;;) {
        if (i >= b.length) return;
        len += (b[i] & 127) * mul;
        mul *= 128;
        if (!(b[i++] & 128)) break;
        if (i > 4) return this.ws.close();
      }
      if (b.length < i + len) return;
      this.buf = b.slice(i + len);
      this.handle(b[0] >> 4, b.subarray(i, i + len));
    }
  }

  handle(type, body) {
    if (type === 2) {
      if (body[1] !== 0) return this.ws.close();
      this.ws.send(packet(0x82, [0, 1, ...str(this.topic), 0]));
      this.pinger = setInterval(() => this.ws.readyState === 1 && this.ws.send(new Uint8Array([0xc0, 0])), (KEEPALIVE * 1000) / 2);
    } else if (type === 9) {
      this.ready = true;
      this.retry = 1000;
      this.onReady();
    } else if (type === 3) {
      const n = (body[0] << 8) | body[1];
      if (dec.decode(body.subarray(2, 2 + n)) === this.topic) this.onMessage(body.slice(2 + n));
    }
  }

  /** live: hat tıkalıysa bekletme, at; geç kalan ses işe yaramaz */
  publish(topic, bytes, live = false) {
    if (live && this.ws?.bufferedAmount > 24000) return;
    if (this.ready && this.ws.readyState === 1) this.ws.send(packet(0x30, str(topic), bytes));
  }

  close() {
    this.closed = true;
    this.ready = false;
    this.ws?.close();
  }
}
