/** Web MIDI girişi; tak-çıkar destekli. onDevices(adlar[]) */
export const midiSupported = () => !!navigator.requestMIDIAccess;

export async function midiAlreadyAllowed() {
  try {
    return midiSupported() && (await navigator.permissions.query({ name: 'midi' })).state === 'granted';
  } catch {
    return false;
  }
}

export async function connectMidi({ onDown, onUp, onDevices }) {
  const access = await navigator.requestMIDIAccess();
  let pedal = false;
  const held = new Set();
  const waiting = new Set();
  const up = (n) => {
    if (held.has(n)) return;
    waiting.delete(n);
    onUp(n);
  };
  const handle = ({ data: [status, n, v] }) => {
    const cmd = status & 0xf0;
    if (cmd === 0x90 && v > 0) {
      held.add(n);
      waiting.delete(n);
      onDown(n, v / 127);
    } else if (cmd === 0x80 || cmd === 0x90) {
      held.delete(n);
      if (pedal) waiting.add(n);
      else up(n);
    } else if (cmd === 0xb0 && n === 64) {
      pedal = v >= 64;
      if (!pedal) [...waiting].forEach(up);
    }
  };
  const scan = () => {
    const inputs = [...access.inputs.values()].filter((i) => i.state === 'connected');
    inputs.forEach((i) => (i.onmidimessage = handle));
    onDevices(inputs.map((i) => i.name || 'MIDI klavye'));
  };
  access.onstatechange = scan;
  scan();
}
