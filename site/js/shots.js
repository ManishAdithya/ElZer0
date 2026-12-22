// The film's shot list. Each section of the page is one camera shot of the 3D event loop,
// framed on the stage of RedisServer's loop that the section is about. Kept apart from the
// WebGL code so the page can label its chapters even when WebGL is unavailable.
export const STAGES = ['select()', 'read', 'parse', 'execute', 'aof flush', 'write'];
const TAU = Math.PI * 2;
export const stageAngle = (i) => Math.PI / 2 - (i / STAGES.length) * TAU; // clockwise from the top
// ring rotation that brings stage f (fractional) to the front, nearest the camera
export const spinFor = (f) => -Math.PI + (f / STAGES.length) * TAU;

// focus: the section's stage (-1: none). dim: darkening behind the content.
// period: ms per trip round the loop. spawn: ms between new requests.
const S = (o) => ({ cam: [0, 0, 10.5], look: [0, 0, 0], tilt: -1.08, x: 0, lift: 0, scale: 1, spin: 0,
  period: 4200, spawn: 80, focus: -1, dim: 0.55, shadeL: 0, labels: 0, ...o });
const focusShot = (i, o = {}) => S({ focus: i, spin: spinFor(i), cam: [0, 0.6, 6.2], look: [0, -1.2, 0], tilt: -1.22, dim: 0.62, ...o });

export const SHOTS = {
  overview: S({ x: 'hero', lift: 0.35, scale: 0.84, dim: 0, shadeL: 1, labels: 1, spawn: 70 }),
  loop: S({ journey: true, cam: [0, 1.1, 7.4], look: [0, -0.6, 0], tilt: -1.3, dim: 0.3, spawn: 90 }),
  features: S({ cam: [0, 8.2, 2.2], tilt: -1.52, scale: 1.1, dim: 0.74, spawn: 60 }),
  console: focusShot(1),
  stream: focusShot(2),
  expiry: S({ cam: [0, 3.2, 3.6], tilt: -1.38, scale: 1.2, dim: 0.66, spawn: 120 }),
  blocking: focusShot(3, { period: 5200 }),
  aof: focusShot(4, { period: 6000 }),
  architecture: S({ cam: [0, 10.5, 0.01], tilt: -1.5707, scale: 0.95, dim: 0.8, spawn: 70 }),
  benchmarks: S({ cam: [0, 0.4, 8.8], tilt: -0.32, scale: 1.05, dim: 0.66, period: 900, spawn: 22 }),
  commands: focusShot(3, { dim: 0.8 }),
  limits: S({ cam: [0, 0, 17], tilt: -0.9, scale: 0.7, dim: 0.66, spawn: 140 }),
  'get-started': focusShot(0, { dim: 0.62 }),
  // the film's own chapters
  film: S({ dim: 0.9, spawn: 200, period: 5200 }),
  what: S({ x: 'beside', lift: 0, scale: 0.84, tilt: -0.85, dim: 0.12, shadeL: 0.35, labels: 1, spawn: 650, period: 5200 }),
  thread: S({ cam: [0, 0, 19], tilt: -0.85, scale: 0.62, dim: 0.42, spawn: 30, period: 3000 }),
  memory: S({ cam: [0, 7.6, 2.4], tilt: -1.52, scale: 1.25, dim: 0.5, spawn: 90 }),
  persist: focusShot(4, { cam: [0, 0.4, 5.4], dim: 0.48, period: 6000 }),
  speed: S({ cam: [0, 0.3, 8.2], tilt: -0.28, scale: 1.1, dim: 0.5, period: 700, spawn: 14 }),
  enter: focusShot(0, { cam: [0, 0.2, 4.6], dim: 0.45 }),
  // the Lab's opening: the whole loop from above
  lab: S({ cam: [0, 10.5, 0.01], tilt: -1.5707, scale: 1.05, dim: 0.5, spawn: 60 }),
};

// Every shot keeps the ring the same size on screen: only the angle, tilt and spin change
// from chapter to chapter. The camera's distance is set from the shot's scale so that
// scale / distance is the same as in the opening shot.
const SIZE = 0.84 / 10.5;
for (const shot of Object.values(SHOTS)) {
  const d = shot.cam.map((c, i) => c - shot.look[i]);
  const len = Math.hypot(...d) || 1, want = shot.scale / SIZE;
  shot.cam = d.map((c, i) => shot.look[i] + (c / len) * want);
}

// What each chapter is about, for the chapter cards and the timecode.
export const CHAPTERS = {
  overview: 'cold open', loop: 'one trip', features: 'the keyspace', console: 'read', stream: 'parse',
  expiry: 'cron · expiry', blocking: 'execute · blocked', aof: 'aof flush', architecture: 'the whole loop',
  benchmarks: 'full speed', commands: 'execute', limits: 'one thread', 'get-started': 'select() · you',
  film: 'the film', what: 'what is this?', thread: 'one thread', memory: 'memory', persist: 'aof', speed: 'full speed', enter: 'select() · you', lab: 'the lab',
};
