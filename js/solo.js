// Öğrencinin tek başına çalıştığı ekran. Bağlantı yoktur; ses cihazdan hiç çıkmaz.
//  free: ne söylüyorsa onun adı ve tam tonda olup olmadığı; piyanodan nota seçilirse o nota hedeftir
//  note: nota çalınır, tekrar edilir      ref: Do çalınır, istenen nota ona göre bulunur
//  rhythm: kalıp çalınır, alkışlanır      range: en kalın ve en ince ses

import { ClapSound, Mic, PianoSound, openAudio } from './audio.js';
import { MIC_TEXT, onGranted, routeOutput } from './devices.js';
import { Keyboard } from './keyboard.js';
import { FREE, Listener, RangeMeter, TOLERANCE, advice, deviation, hzToMidi, noteName, octaves } from './music.js';
import { Piano } from './piano.js';
import { Rhythm, randomRhythm, rhythmAdvice } from './rhythm.js';
import { Roll } from './roll.js';
import { Gate, Question } from './sequence.js';

const $ = (id) => document.getElementById('solo-' + id);
const FREE_TOLERANCE = 25; // serbestte en yakın notaya bakılır; pay dersten dar olmalı
const NOTE_MS = 1400;
const NEXT_MS = 1900;
const NONE = new Question([]);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export class Solo {
  constructor({ store, pickDevice }) {
    Object.assign(this, { store, pickDevice });
    document.getElementById('solo').hidden = false;
    this.ctx = openAudio();
    this.synth = new PianoSound(this.ctx);
    this.claps = new ClapSound(this.ctx);
    this.gate = new Gate();
    this.listener = new Listener();
    this.question = NONE;
    this.mode = 'free';
    this.solved = 0;
    this.hard = false;
    this.shown = {};
    try { this.range = JSON.parse(store.get('range', 'null')); } catch { this.range = null; }

    this.piano = new Piano($('piano'), { onDown: (n) => this.key(n), onUp: (n) => this.keyUp(n), onLift() {} }, 19);
    new Keyboard(this.piano);
    $('oct-down').onclick = () => this.piano.shift(-1);
    $('oct-up').onclick = () => this.piano.shift(1);
    this.roll = new Roll($('graph'), this.piano);
    for (const r of document.querySelectorAll('input[name=solo-mode]')) {
      r.checked = r.value === 'free';
      r.onchange = () => this.setMode(r.value);
    }
    $('again').onclick = () => this.play();
    $('next').onclick = () => (this.mode === 'range' ? this.measure() : this.mode === 'free' ? this.ask(NONE) : this.next());
    $('level').onclick = () => {
      this.hard = !this.hard;
      this.next();
    };
    $('back').onclick = () => {
      history.replaceState(null, '', location.pathname);
      location.reload();
    };

    this.mic = new Mic(this.ctx, {
      onFrame: (f) => this.frame(f),
      onState: (state) => {
        this.micState = state;
        this.notices();
      },
      onClap: ({ t, p }) => {
        if (this.question.beats && this.question.open && !this.claps.covers(t)) this.question.clap(t, p);
      },
    });
    this.ctx.onstatechange = () => this.notices();
    routeOutput(this.ctx);
    onGranted('microphone', () => this.micState !== 'ok' && this.startMic());
    this.startMic();
    setInterval(() => {
      if (this.micState === 'ok' && this.mic.dead) this.micState = 'dead';
      else if (this.micState === 'dead' && !this.mic.dead) this.micState = 'ok';
      this.notices();
    }, 2000);
    this.setMode('free');
    const loop = () => {
      requestAnimationFrame(loop);
      this.draw();
    };
    loop();
  }
  /** Ses hiç işlenmez: ölçüm en doğru hâliyle kalır. Hoparlörden dönen notayı Gate eler. */
  startMic() {
    return this.mic.start({ echo: false, gain: false });
  }
  wake() {
    this.ctx.resume().then(() => this.notices(), () => {});
    if (this.micState === 'interrupted') this.startMic();
  }

  // --- alıştırmalar
  setMode(mode) {
    this.mode = mode;
    clearTimeout(this.nextTimer);
    this.claps.stop();
    document.getElementById('solo').dataset.mode = mode;
    $('next').textContent = { free: 'Notayı bırak', range: 'Baştan ölç' }[mode] || 'Başka soru';
    if (mode === 'free') this.ask(NONE);
    else if (mode === 'range') {
      this.ask(NONE);
      this.meter = new RangeMeter(this.range);
    } else this.next();
  }
  measure() {
    this.range = null;
    this.meter = new RangeMeter();
    this.store.set('range', 'null');
  }
  ask(question, sound = question.notes) {
    clearTimeout(this.nextTimer);
    this.question = question;
    this.sound = sound;
    this.listener.reset(question.notes[0] ?? FREE);
    this.piano.setTarget(question.notes);
    $('level').textContent = this.hard ? 'Zor' : 'Kolay';
    this.buttons();
  }
  buttons() {
    const { open, complete } = this.question;
    $('again').disabled = !open;
    $('next').disabled = this.mode === 'free' && !open && !complete;
  }
  next() {
    if (this.mode === 'rhythm') {
      this.ask(new Rhythm(randomRhythm(this.hard ? 1 : 0)));
      return this.play();
    }
    const { lo, hi } = this.range && this.range.hi - this.range.lo >= 7 ? this.range : { lo: 57, hi: 72 };
    const last = this.question.notes[0];
    if (this.mode === 'note') {
      const all = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((m) => m !== last);
      this.ask(new Question([pick(all)]));
    } else {
      const mid = (lo + hi) / 2 - 5;
      const home = 12 * Math.round(mid / 12);
      this.ask(new Question([pick([2, 4, 5, 7, 9, 11].map((i) => home + i).filter((m) => m !== last))]), [home]);
    }
    this.piano.show(this.question.notes[0]);
    this.play();
  }
  play() {
    if (this.ctx.state !== 'running') this.ctx.resume();
    if (this.question.beats) return this.claps.play(this.question.beats);
    const notes = this.sound;
    this.gate.note(performance.now());
    notes.forEach((n) => this.synth.on(n, 0.8));
    setTimeout(() => notes.forEach((n) => this.synth.off(n)), NOTE_MS);
  }
  key(n) {
    if (this.ctx.state !== 'running') this.ctx.resume();
    this.gate.note(performance.now());
    this.synth.on(n, 0.8);
    this.piano.show(n);
    this.piano.mark(n, true);
    if ((this.mode === 'free' || this.mode === 'note') && this.question.notes[0] !== n) this.ask(new Question([n]));
    else if (this.question.complete && this.mode === 'free') this.ask(new Question([n]));
  }
  keyUp(n) {
    this.synth.off(n);
    this.piano.mark(n, false);
  }
  right() {
    this.solvedAt = performance.now();
    this.solved++;
    this.buttons();
    this.nextTimer = setTimeout(() => (this.mode === 'free' ? this.ask(NONE) : this.next()), NEXT_MS);
  }

  // --- mikrofon
  frame({ hz, rms }) {
    const now = performance.now();
    const clear = this.gate.push(now, this.synth.audible, hz > 0, rms);
    if (!clear) {
      this.listener.cut();
      this.question.cut();
    }
    if (!hz || !clear || this.mode === 'rhythm') return;
    const midi = hzToMidi(hz);
    this.listener.add(now, midi);
    const target = this.question.notes[0];
    const cents = target === undefined ? (midi - Math.round(midi)) * 100 : deviation(midi, target);
    this.roll.add(now, midi, Math.abs(cents) <= this.tolerance ? 0 : Math.sign(cents));
    // Ses ekrandaki tuşların dışına çıktıysa piyano onu izlesin
    const out = midi < this.piano.start - 0.5 || midi > this.piano.end + 0.5;
    if (!out) this.outAt = null;
    else if (now - (this.outAt ??= now) > 300) this.piano.show(Math.round(midi));
    if (this.mode === 'range' && this.meter.add(now, midi)) {
      this.range = { lo: this.meter.lo, hi: this.meter.hi };
      this.store.set('range', JSON.stringify(this.range));
    }
    if (this.question.open && this.question.add(now, midi)) this.right();
  }
  get tolerance() {
    return this.question.notes.length ? TOLERANCE : FREE_TOLERANCE;
  }

  // --- ekran
  draw() {
    const now = performance.now();
    const { question, mode } = this;
    if (question.beats && question.open && question.tick(this.ctx.currentTime * 1000 - 90) && question.complete) this.right();
    const voice = this.listener.read(now);
    const live = voice.mode === 'live';
    let word = '';
    let sub = '';
    let side = 'none';
    if (question.complete) {
      word = 'Doğru!';
      side = '0';
    } else if (question.beats) {
      if (this.claps.at !== null) word = 'Dinle';
      else if (!question.ended) word = 'Devam et';
      else if (question.result) [word, sub] = ['Tekrar dene', rhythmAdvice(question.result)];
      else word = 'Şimdi sen alkışla';
    } else if (mode === 'range') {
      const r = this.range;
      word = r ? `${noteName(r.lo)} – ${noteName(r.hi)}` : 'Rahat bir ses tut';
      sub = r ? `${r.hi - r.lo >= 5 ? `Yaklaşık ${octaves(r.hi - r.lo)}. ` : ''}Yavaşça kalınlaş, sonra incel` : 'Sonra yavaşça kalınlaş, ardından incel';
      if (live) side = '0';
    } else if (question.open) {
      const name = noteName(question.notes[0]);
      if (live) {
        [word, sub] = advice(voice.cents);
        side = Math.abs(voice.cents) <= TOLERANCE ? '0' : String(Math.sign(voice.cents));
      } else if (this.synth.audible) word = mode === 'ref' ? 'Do’yu dinle' : 'Dinle';
      else {
        word = mode === 'ref' ? `Şimdi: ${name}` : `${name} söyle`;
        if (voice.mode === 'last') sub = Math.abs(voice.cents) <= TOLERANCE ? 'Doğru yerdesin, biraz daha uzun tut' : `${advice(voice.cents)[0]} kaldı. ${advice(voice.cents)[1]}`;
        else if (mode === 'ref') sub = 'Duyduğun Do’ya göre bul';
      }
    } else if (live) {
      word = noteName(voice.near);
      const off = Math.abs(voice.cents) > FREE_TOLERANCE;
      side = off ? String(Math.sign(voice.cents)) : '0';
      sub = off ? (voice.cents < 0 ? 'Biraz pes, sesini biraz yükselt' : 'Biraz tiz, sesini biraz alçalt') : 'Tam tonda';
    } else {
      word = 'Bir ses tut';
      sub = 'Belli bir nota çalışmak için piyanodan seç';
    }
    this.put('word', word);
    this.put('amount', sub);
    this.put('score', this.solved ? `${this.solved} doğru` : '');
    if (this.shown.side !== side) $('verdict').dataset.side = this.shown.side = side;
    if (question.beats) this.roll.draw(now, { mode: 'rhythm', rhythm: { beats: question.beats, claps: question.shown, result: question.result, at: this.claps.at, top: 'Ritim', bottom: 'Sen' } });
    else this.roll.drawRoll(now, { target: question.notes[0] ?? null, range: mode === 'range' ? this.range : null, live: now - (this.roll.points.at(-1)?.t || 0) < 200 });
  }
  put(id, text) {
    if (this.shown[id] !== text) $(id).textContent = this.shown[id] = text;
  }
  notices() {
    const bad = MIC_TEXT[this.micState]?.[0];
    const paused = this.ctx.state !== 'running' && this.micState === 'ok';
    const el = $('notice');
    el.hidden = !bad && !paused;
    const b = el.lastElementChild;
    el.firstElementChild.textContent = bad || 'Ses duraklatıldı.';
    b.hidden = bad && ['asking', 'unsupported'].includes(this.micState);
    b.textContent = !bad ? 'Sesi aç' : this.micState === 'dead' ? 'Mikrofon seç' : 'Tekrar dene';
    b.onclick = () => {
      this.ctx.resume();
      if (this.micState === 'dead') this.pickDevice();
      else if (bad) this.startMic();
    };
  }
}
