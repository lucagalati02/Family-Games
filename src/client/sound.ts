/** Small synthesized sounds. Each one repeats something already on screen. */
let context: AudioContext | null = null;
export let muted = false;
export const setMuted = (value: boolean) => { muted = value; };
export const unlockSound = () => {
  context ??= new AudioContext();
  void context.resume();
};

function tone(freq: number, start: number, length: number, type: OscillatorType = 'sine', level = 0.18) {
  if (muted || !context || context.state !== 'running') return;
  const osc = context.createOscillator();
  const gain = context.createGain();
  const at = context.currentTime + start;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(level, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  osc.connect(gain).connect(context.destination);
  osc.start(at);
  osc.stop(at + length);
}

export const sounds = {
  tap: (delay = 0) => tone(520, delay, 0.09, 'triangle', 0.12),
  chime: (rank: number) => { tone(520 + (8 - rank) * 60, 0, 0.5); tone(780 + (8 - rank) * 90, 0.08, 0.6, 'sine', 0.12); },
  strike: () => { tone(110, 0, 0.5, 'sawtooth', 0.22); tone(104, 0, 0.5, 'square', 0.08); },
  click: () => tone(900, 0, 0.06, 'square', 0.1),
  buzzed: () => { tone(440, 0, 0.15, 'triangle', 0.25); tone(660, 0.13, 0.3, 'triangle', 0.25); },
  tick: () => tone(1000, 0, 0.04, 'sine', 0.06),
  bank: () => { for (let i = 0; i < 6; i++) tone(400 + i * 70, i * 0.07, 0.08, 'triangle', 0.1); tone(880, 0.45, 0.6); },
};
