// Sound, generated from the loop itself with the Web Audio API: no audio files.
// A low drone is the event loop idling; each stage the thread passes plays a short note
// (six stages, six notes of a pentatonic scale); a PING is a high blip and its +PONG a
// rising answer; scrolling fast opens the filter, like load on the server; every cut
// between chapters is a soft breath of filtered noise. Off until the visitor turns it on.
const KEY = 'elzer0-sound';
const NOTES = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2]; // pentatonic over the stage order

let ctx = null, master = null, filter = null, on = false, noise = null;

const build = () => {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 380;
  filter.Q.value = 4;
  filter.connect(master);
  // the drone: a root, a fifth and a detuned octave
  [[55, 'sine', 0.5], [82.4, 'triangle', 0.18], [110.6, 'sine', 0.22]].forEach(([f, type, g]) => {
    const o = ctx.createOscillator(), v = ctx.createGain();
    o.type = type; o.frequency.value = f; v.gain.value = g;
    o.connect(v).connect(filter);
    o.start();
  });
  // slow movement in the filter
  const lfo = ctx.createOscillator(), depth = ctx.createGain();
  lfo.frequency.value = 0.07; depth.gain.value = 120;
  lfo.connect(depth).connect(filter.frequency);
  lfo.start();
  // a second of white noise, reused for the cuts
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
};

const blip = (freq, { dur = 0.14, gain = 0.05, type = 'sine', glide = 0 } = {}) => {
  if (!on) return;
  const t = ctx.currentTime, o = ctx.createOscillator(), v = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(freq * glide, t + dur);
  v.gain.setValueAtTime(0, t);
  v.gain.linearRampToValueAtTime(gain, t + 0.004);
  v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(v).connect(master);
  o.start(t); o.stop(t + dur + 0.02);
};

export const sound = {
  get on() { return on; },
  async set(v) {
    on = v;
    try { localStorage.setItem(KEY, v ? '1' : '0'); } catch {}
    if (!v && !ctx) return on;
    if (!ctx) build();
    if (ctx.state === 'suspended') await ctx.resume();
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(v ? 0.9 : 0, ctx.currentTime, 0.35);
    return on;
  },
  wanted() { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } },
  stage(i) { blip(440 * NOTES[i % NOTES.length], { gain: 0.035, dur: 0.22 }); },
  ping() { blip(1320, { gain: 0.04, dur: 0.08, type: 'triangle' }); },
  pong() { blip(880, { gain: 0.05, dur: 0.3, glide: 1.5 }); },
  cut() {
    if (!on) return;
    const t = ctx.currentTime, src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), v = ctx.createGain();
    src.buffer = noise;
    bp.type = 'bandpass'; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.5);
    v.gain.setValueAtTime(0, t);
    v.gain.linearRampToValueAtTime(0.05, t + 0.12);
    v.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    src.connect(bp).connect(v).connect(master);
    src.start(t); src.stop(t + 0.65);
  },
  speed(k) { if (on) filter.frequency.setTargetAtTime(380 + k * 2600, ctx.currentTime, 0.08); },
};
