// The world behind the whole page: ElZer0's event loop in 3D, filmed as one continuous shot.
//
// One bright comet (the single command thread) sweeps round a ring past the six stages
// RedisServer runs in every iteration. Clients send requests (orange) that land on the ring
// and wait until the thread passes, then fly home as replies (blue). Every section of the
// page is a camera shot of this one world, framed on the stage that section is about, and
// scrolling moves the camera from shot to shot. Nothing here is measured data: speeds and
// traffic are a picture of how the server is built.
//
// The opening: the loader's ring hands over to this one at the same size, facing the
// viewer; the comet runs one lap and the six stages pop into place as it passes; then the
// ring grows, tilts back and glides into position while memory and clients light up.
//
// The restaurant (the "what is this?" chapter) drives this world through order(): a
// labelled request flies in from a button, waits on the ring, is served when the thread
// reaches it, and its answer flies back.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RGBShiftShader } from 'three/addons/shaders/RGBShiftShader.js';
import { STAGES, SHOTS, stageAngle, spinFor } from './shots.js';

const TAU = Math.PI * 2;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutBack = (t) => { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

// a soft round dot, drawn once, for particles that should read as glowing discs
let dotTex = null;
const dotTexture = () => {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  dotTex = new THREE.CanvasTexture(c);
  return dotTex;
};

export function startWorld({ canvas, host, labels, reduced, journey, introFrom = null }) {
  const root = document.documentElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  // Phones and tablets get a lighter world: no bloom pass (the glow comes from the soft dot
  // textures instead), fewer particles, and a resolution that stays sharp. Resolution adapts to
  // the machine: it steps down if frames keep running long, but on a phone never below 1.25x.
  const LITE = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
  const RATIOS = LITE ? [2, 1.75, 1.5, 1.25] : [1.5, 1.25, 1, 0.8, 0.65];
  let ratioIdx = RATIOS.findIndex((r) => r <= Math.min(devicePixelRatio || 1, RATIOS[0]));
  if (ratioIdx < 0) ratioIdx = RATIOS.length - 1;
  renderer.setPixelRatio(RATIOS[ratioIdx]);
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
  const world = new THREE.Group();
  const loop = new THREE.Group();
  world.add(loop);
  scene.add(world);

  const R = 2.7;
  const ORANGE = new THREE.Color('#ff6a2b');
  const BLUE = new THREE.Color('#5aa2ff');
  const WHITE = new THREE.Color('#eef1f6');

  // The ring: a thin tube for the glow, plus a line along it. A tube this thin can become
  // narrower than a pixel when the resolution steps down, and then parts of it vanish; a
  // line is always drawn at least one pixel wide, so the ring never breaks up.
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xc9d1e0, transparent: true, opacity: 0.85 });
  loop.add(new THREE.Mesh(new THREE.TorusGeometry(R, LITE ? 0.024 : 0.016, 8, 512), ringMat));
  const ringLineMat = new THREE.LineBasicMaterial({ color: 0xdfe5ef, transparent: true, opacity: 0.9 });
  {
    const pts = [];
    for (let i = 0; i < 720; i++) { const a = (i / 720) * TAU; pts.push(new THREE.Vector3(Math.cos(a) * R, Math.sin(a) * R, 0)); }
    loop.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), ringLineMat));
  }
  const bandMat = new THREE.MeshBasicMaterial({ color: 0x1b2130, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  loop.add(new THREE.Mesh(new THREE.RingGeometry(R - 0.22, R + 0.22, 256), bandMat));
  const tickMat = new THREE.LineBasicMaterial({ color: 0x3a4357, transparent: true, opacity: 0.9 });
  {
    const pts = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * TAU, l = i % 20 === 0 ? 0.32 : i % 5 === 0 ? 0.16 : 0.07;
      pts.push(new THREE.Vector3(Math.cos(a) * (R + 0.26), Math.sin(a) * (R + 0.26), 0));
      pts.push(new THREE.Vector3(Math.cos(a) * (R + 0.26 + l), Math.sin(a) * (R + 0.26 + l), 0));
    }
    loop.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), tickMat));
  }

  const wasPassing = STAGES.map(() => false);
  const stageNodes = STAGES.map((name, i) => {
    const a = stageAngle(i);
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 16), new THREE.MeshBasicMaterial({ color: WHITE.clone() }));
    m.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    loop.add(m);
    // a halo that marks the stage a section is about
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.19, 48),
      new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0, side: THREE.DoubleSide }));
    halo.position.copy(m.position);
    loop.add(halo);
    const el = document.createElement('span');
    el.className = 'gl-label';
    el.innerHTML = `<b>${String(i + 1).padStart(2, '0')}</b>${name}`;
    labels.appendChild(el);
    return { m, halo, el, a };
  });

  const TRAIL = 70;
  const cursor = new THREE.Mesh(new THREE.SphereGeometry(0.09, 24, 24), new THREE.MeshBasicMaterial({ color: WHITE }));
  loop.add(cursor);
  const trailPos = new Float32Array(TRAIL * 3), trailCol = new Float32Array(TRAIL * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  loop.add(new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending })));

  // a ring of light that flashes where the thread serves one of the visitor's orders
  const flashes = Array.from({ length: 8 }, () => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.14, 40),
      new THREE.MeshBasicMaterial({ color: WHITE, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    loop.add(m);
    return { m, t: -1e9 };
  });
  const flashAt = (a, now) => {
    const f = flashes.reduce((o, x) => (x.t < o.t ? x : o));
    f.t = now;
    f.m.position.set(Math.cos(a) * R, Math.sin(a) * R, 0.01);
  };

  const CLIENTS = LITE ? 24 : 46, clients = [];
  const clientMat = new THREE.PointsMaterial({ color: 0x8b95aa, size: 0.07, transparent: true, opacity: 0.85 });
  {
    const pos = new Float32Array(CLIENTS * 3);
    for (let i = 0; i < CLIENTS; i++) {
      const u = Math.random() * 2 - 1, t = Math.random() * TAU, r = 5.2 + Math.random() * 1.6, s = Math.sqrt(1 - u * u);
      const v = new THREE.Vector3(s * Math.cos(t) * r, s * Math.sin(t) * r * 0.62, u * r * 0.7);
      clients.push(v);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    world.add(new THREE.Points(g, clientMat));
  }

  // keys resting in memory, inside the ring
  const DUST = LITE ? 320 : 900;
  const dustMat = new THREE.PointsMaterial({ color: 0x46506a, size: 0.025, transparent: true, opacity: 0.7 });
  {
    const pos = new Float32Array(DUST * 3);
    for (let i = 0; i < DUST; i++) {
      const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * (R - 0.35);
      pos.set([Math.cos(a) * r, Math.sin(a) * r, (Math.random() - 0.5) * 0.25], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    loop.add(new THREE.Points(g, dustMat));
  }

  const MAX = 300;
  const pPos = new Float32Array(MAX * 3), pCol = new Float32Array(MAX * 3);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  // Particles move anywhere, and unused ones are parked out of sight. three.js would compute
  // their bounding box once and could then skip the whole layer as off-screen forever, so
  // these layers are never culled.
  const traffic = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.11, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  traffic.frustumCulled = false;
  traffic.material.depthTest = false; // same reason as the orders: never sliced by the ring's band
  traffic.renderOrder = 9;
  scene.add(traffic);
  // the visitor's orders are drawn bigger, on their own layer
  const OMAX = 48;
  const oPos = new Float32Array(OMAX * 3), oCol = new Float32Array(OMAX * 3);
  const oGeo = new THREE.BufferGeometry();
  oGeo.setAttribute('position', new THREE.BufferAttribute(oPos, 3));
  oGeo.setAttribute('color', new THREE.BufferAttribute(oCol, 3));
  // each order is an orange glow with a bright white core, so it is easy to follow
  const orderGlow = new THREE.Points(oGeo, new THREE.PointsMaterial({ size: 1.25, vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, map: dotTexture() }));
  const orderCore = new THREE.Points(oGeo, new THREE.PointsMaterial({ size: 0.38, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, map: dotTexture() }));
  orderGlow.frustumCulled = false; orderCore.frustumCulled = false;
  // a point sprite is a flat square facing the viewer, while the ring lies on a tilted plane:
  // depth-tested, the ring's band slices off whichever half lies 'behind' it. Orders are drawn
  // over everything, whole.
  for (const o of [orderGlow, orderCore]) { o.material.depthTest = false; o.renderOrder = 10; }
  orderCore.renderOrder = 11;
  scene.add(orderGlow, orderCore);
  const blank = () => ({ s: 0, t: 0, a: 0, c: 0, from: new THREE.Vector3(), p: new THREE.Vector3(), home: null, cb: null, tag: null, order: null });
  const P = Array.from({ length: MAX }, blank);
  const O = Array.from({ length: OMAX }, blank);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.5, 0.12);
  composer.addPass(bloom);
  // scrolling fast tears the picture apart, like a lens at speed
  const rgb = new ShaderPass(RGBShiftShader);
  rgb.uniforms.amount.value = 0;
  composer.addPass(rgb);
  composer.addPass(new OutputPass());

  // ---------------------------------------------------------------- shots along the page
  let W = 1, H = 1, wide = true, anchors = [];
  const sections = Object.keys(SHOTS).map((id) => document.getElementById(id)).filter(Boolean);
  const resize = () => {
    W = innerWidth; H = innerHeight; wide = W > 900;
    const pr = renderer.getPixelRatio();
    renderer.setSize(W, H, false);
    if (!LITE) { // phones skip the bloom pass entirely, so they never allocate its buffers
      composer.setPixelRatio(pr);
      composer.setSize(W, H);
      // the glow is soft anyway: render it at half resolution, a quarter of the work
      bloom.setSize(Math.round((W * pr) / 2), Math.round((H * pr) / 2));
    }
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
  };
  // 'beside' shots put the ring in the free space to the right of their section's content
  let besideRight = 0;
  const measureBeside = () => {
    const el = document.querySelector('[data-ring-beside]');
    // layout positions, not on-screen boxes: the section's tilt-in animation skews those mid-scroll.
    // The headline is allowed to run wider than the column, so it is left out.
    besideRight = el ? el.offsetLeft + Math.max(...[...el.children].filter((c) => !c.matches('.mega')).map((c) => c.offsetLeft + c.offsetWidth)) : 0;
  };
  const measureAnchors = () => {
    measureBeside();
    anchors = sections.map((s) => ({ id: s.id, top: s.getBoundingClientRect().top + scrollY - innerHeight * 0.5 })).sort((x, y) => x.top - y.top);
    anchors[0].top = -Infinity;
  };
  const measure = () => { resize(); measureAnchors(); };
  measure();
  let sizeKey = W + 'x' + H;
  addEventListener('resize', () => {
    const k = innerWidth + 'x' + innerHeight;
    if (k !== sizeKey) { sizeKey = k; resize(); }
    measureAnchors();
  });
  let anchorTimer = 0;
  new ResizeObserver(() => { clearTimeout(anchorTimer); anchorTimer = setTimeout(measureAnchors, 120); }).observe(document.body);

  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  const besideFit = (shot) => {
    // centre the ring in the space right of the content, scaled to fit inside it
    const free = W - besideRight - 24;
    if (free < 380) return null;                    // too narrow: leave it behind the content
    const dist = Math.hypot(shot.cam[0] - shot.look[0], shot.cam[1] - shot.look[1], shot.cam[2] - shot.look[2]);
    const half = dist * Math.tan((camera.fov * Math.PI) / 360);   // world units from centre to top edge
    const cx = besideRight + 24 + free / 2;
    const x = ((cx / W) * 2 - 1) * half * (W / H);
    const fit = (0.42 * free * half) / (R * (H / 2)); // the ring's radius on screen: 42% of the free width
    return { x, scale: Math.min(shot.scale, fit) };
  };
  // no room beside the content: put the ring inside the window the panel opens for it, and
  // keep it there as the page scrolls (the window's position is read every frame)
  const viewEl = document.getElementById('dinerView');
  let inWindow = false;
  const windowFit = (shot) => {
    if (!viewEl || !viewEl.offsetParent) return null;
    const r = viewEl.getBoundingClientRect();
    const dist = Math.hypot(shot.cam[0] - shot.look[0], shot.cam[1] - shot.look[1], shot.cam[2] - shot.look[2]);
    const half = dist * Math.tan((camera.fov * Math.PI) / 360);
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    // the tilted ring is about 0.65 as tall as it is wide
    const radiusPx = Math.min(0.4 * r.width, (0.36 * r.height) / 0.65);
    return {
      x: ((cx / W) * 2 - 1) * half * (W / H),
      lift: -((cy / H) * 2 - 1) * half,
      scale: (radiusPx * half) / (R * (H / 2)),
    };
  };
  const resolve = (shot) => {
    const b = shot.x === 'beside' ? besideFit(shot) : null;
    const v = shot.x === 'beside' && !b ? windowFit(shot) : null;
    return { ...shot,
      x: shot.x === 'hero' ? (wide ? Math.min(3.3, (W / H) * 1.6) : 0) : shot.x === 'beside' ? (b ? b.x : v ? v.x : 0) : shot.x,
      lift: v ? v.lift : shot.lift,
      scale: shot.x === 'hero' && !wide ? 0.8 : b ? b.scale : v ? v.scale : shot.x === 'beside' ? 0.8 : shot.scale,
      windowed: !!v,
      spin: shot.journey ? spinFor(journey.f) : shot.spin ?? 0 };
  };
  // the blended shot for the current scroll position
  const currentShot = () => {
    const y = scrollY;
    let i = 0;
    while (i < anchors.length - 1 && anchors[i + 1].top <= y) i++;
    const a = resolve(SHOTS[anchors[i].id]);
    const next = anchors[i + 1];
    let k = 0, b = a;
    if (next) {
      // blend to the next shot only while the next section rises from the bottom of the
      // screen to its middle, so a long section keeps its own shot until its very end
      const from = Math.max(anchors[i].top, next.top - H * 0.5);
      k = smooth(Math.min(1, Math.max(0, (y - from) / Math.max(1, next.top - from))));
      b = resolve(SHOTS[next.id]);
    }
    const mix = (key) => lerp(a[key], b[key], k);
    const v3 = (key) => a[key].map((n, j) => lerp(n, b[key][j], k));
    return {
      id: k < 0.5 || !next ? anchors[i].id : next.id,
      cam: v3('cam'), look: v3('look'), tilt: mix('tilt'), x: mix('x'), scale: mix('scale'), lift: mix('lift'),
      period: mix('period'), spawn: mix('spawn'), dim: mix('dim'), shadeL: mix('shadeL'), labels: mix('labels'), spin: mix('spin'),
      focusA: a.focus, focusB: b.focus, k, jw: (a.journey ? 1 - k : 0) + (b.journey ? k : 0),
      windowed: (a.windowed && k < 0.5) || (b.windowed && k >= 0.5),
    };
  };

  // ---------------------------------------------------------------- input
  let px = 0, py = 0, tx = 0, ty = 0;
  addEventListener('pointermove', (e) => { tx = (e.clientX / W - 0.5) * 2; ty = (e.clientY / H - 0.5) * 2; }, { passive: true });

  const norm = (a) => ((a % TAU) + TAU) % TAU;
  const angDiff = (a, b) => { let d = norm(b - a); if (d > Math.PI) d -= TAU; return d; };
  const tmp = new THREE.Vector3(), v2 = new THREE.Vector3(), ring = new THREE.Vector3(), look = new THREE.Vector3();
  const start = performance.now();
  let introStart = start, revealed = false;
  let last = start, lastSpawn = 0, phase = 0, raf = 0, shotId = '', lastCa = Math.PI / 2, speed = 0;
  let power = 1, powerTarget = 1, memGlow = 0, lastPeriod = 4200, prevCa = Math.PI / 2, comet = Math.PI / 2;

  const screenToWorld = (x, y, depth = 4) => {
    const ndc = new THREE.Vector3((x / W) * 2 - 1, -(y / H) * 2 + 1, 0.5).unproject(camera);
    return camera.position.clone().addScaledVector(ndc.sub(camera.position).normalize(), depth);
  };
  const toScreen = (v) => { v2.copy(v).project(camera); return [(v2.x * 0.5 + 0.5) * W, (-v2.y * 0.5 + 0.5) * H, v2.z < 1]; };

  const spawn = (now) => {
    const q = P.find((x) => x.s === 0);
    if (!q) return;
    q.s = 1; q.t = now; q.c = (Math.random() * CLIENTS) | 0; q.a = Math.random() * TAU;
    q.home = null; q.cb = null;
    world.localToWorld(q.from.copy(clients[q.c]));
  };
  // the visitor as a client: a request from a point on the screen, answered where it is served
  const fire = (clientX, clientY, onReply) => {
    const q = P.find((x) => x.s === 0);
    if (!q) return false;
    q.s = 1; q.t = performance.now(); q.c = 0;
    q.a = lastCa - 2.2; // lands ahead of the thread, which serves it moments after it arrives
    q.from.copy(screenToWorld(clientX, clientY));
    q.home = q.from.clone();
    q.cb = onReply;
    return true;
  };

  // the restaurant: one labelled order from a point on the screen. Its hooks are called as it
  // lands on the ring, as the thread serves it (which returns the answer's label), and as the
  // answer gets back to where it came from.
  let queued = 0;
  const order = ({ x, y, label = '', onArrive, onServe, onReply, small = false }) => {
    const q = O.find((o) => o.s === 0);
    if (!q) return false;
    q.s = 1; q.t = performance.now();
    // queue up ahead of the thread, one behind another: far enough ahead that the thread
    // reaches the order about a second after it lands (the flight takes a second)
    q.a = lastCa - (1000 / lastPeriod) * TAU - 1.1 - (queued++ % 22) * 0.24;
    q.from.copy(screenToWorld(x, y));
    q.home = q.from.clone();
    q.order = { onArrive, onServe, onReply, small };
    if (label && !small) {
      q.tag = document.createElement('span');
      q.tag.className = 'gl-tag';
      q.tag.textContent = label;
      labels.appendChild(q.tag);
    }
    return true;
  };
  const waitingOrders = () => O.filter((o) => o.s === 1 || o.s === 2).length;

  // ---------------------------------------------------------------- one frame
  const vars = {};
  const setVar = (k, v) => { if (vars[k] !== v) { vars[k] = v; host.style.setProperty(k, v); } };
  const setStyle = (el, k, v) => { if (el['_' + k] !== v) { el['_' + k] = v; el.style[k] = v; } };
  // adaptive quality: if frames keep running long, step the resolution down (never back up
  // in the same visit, so it does not oscillate)
  let slow = 0, sampled = 0;
  const adapt = (dt) => {
    if (document.hidden || dt > 250) return;        // a background tab or a hitch, not a trend
    sampled++;
    slow = dt > 24 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 40 && ratioIdx < RATIOS.length - 1 && sampled > 90) {
      ratioIdx++; slow = 0;
      renderer.setPixelRatio(RATIOS[ratioIdx]);
      resize();
    }
  };

  const frame = (now) => {
    const rawDt = now - last; const dt = Math.min(64, rawDt); adapt(rawDt); last = now;
    const shot = currentShot();
    speed += (Math.min(1, Math.abs(journey.v || 0) / 4000) - speed) * 0.12;
    journey.speed = speed;
    rgb.uniforms.amount.value = speed * 0.0045;
    rgb.enabled = speed > 0.02; // the colour split costs a full-screen pass: only while scrolling fast
    bloom.strength = 0.75 + speed * 0.7 + memGlow * 0.5;
    if (shot.id !== shotId) { shotId = shot.id; host.dispatchEvent(new CustomEvent('shot', { detail: shot.id })); }
    const win = shot.id === 'what' && !!viewEl && !!viewEl.offsetParent && besideRight > 0 && W - besideRight - 24 < 380;
    if (win !== inWindow) { inWindow = win; root.classList.toggle('ring-window', inWindow); }
    power += (powerTarget - power) * (1 - Math.exp(-dt / 120));
    memGlow *= Math.exp(-dt / 500);

    // ---- the opening. T: seconds since the loader finished
    if (root.classList.contains('is-loading')) introStart = now;
    const T = reduced ? 99 : (now - introStart) / 1000;
    const lap = clamp01(T / 1.35);                       // the comet's first lap
    const grow = easeInOut(clamp01((T - 0.55) / 1.9));   // the ring grows and tilts into place
    const light = clamp01((T - 1.1) / 1.2);              // memory and clients light up
    if (!revealed && T > 1.55) { revealed = true; dispatchEvent(new CustomEvent('elzer0:reveal')); }

    // at the start of the opening, the ring faces the viewer at the loader's size and place
    const dist = Math.hypot(shot.cam[0] - shot.look[0], shot.cam[1] - shot.look[1], shot.cam[2] - shot.look[2]);
    const loaderR = introFrom ? introFrom.r : 52;
    const scale0 = (loaderR * dist * Math.tan((camera.fov * Math.PI) / 360)) / (R * (H / 2));
    const lift0 = introFrom ? -((introFrom.y - H / 2) / (H / 2)) * dist * Math.tan((camera.fov * Math.PI) / 360) : 0;

    px += (tx - px) * 0.05; py += (ty - py) * 0.05;
    world.position.set(lerp(0, shot.x, grow), lerp(lift0, shot.lift, grow), 0);
    world.scale.setScalar(lerp(scale0, shot.scale, grow));
    world.rotation.set(py * 0.1 * grow, px * 0.18 * grow, 0);
    loop.rotation.x = lerp(0, shot.tilt, grow);
    loop.rotation.z = lerp(0, shot.spin, grow);
    camera.position.set(shot.cam[0], shot.cam[1], shot.cam[2]);
    camera.lookAt(look.set(shot.look[0], shot.look[1], shot.look[2]));
    world.updateMatrixWorld(true);
    setVar('--dim', (shot.dim * grow).toFixed(2));
    setVar('--shade-l', (shot.shadeL * grow).toFixed(2));
    setVar('--intro', T > 0 ? '1' : '0');
    bandMat.opacity = 0.35 * light;
    tickMat.opacity = 0.9 * light;
    clientMat.opacity = 0.85 * light * power;
    dustMat.opacity = (0.7 + 0.25 * Math.sin(now / 900) + memGlow * 0.6) * light * power;
    dustMat.color.setRGB(0.27 + memGlow * 0.5, 0.31 + memGlow * 0.3, 0.42 + memGlow * 0.1);
    ringMat.opacity = 0.85 * (0.35 + 0.65 * power);
    ringLineMat.opacity = 0.9 * (0.35 + 0.65 * power);

    // the thread: one quick lap in the opening, then free-running, except in the journey
    // where it rides to the slide's stage
    //
    // The comet is a real object with a speed limit: each frame it glides towards where it
    // should be by at most MAX_STEP radians, so it never teleports, whether a frame is slow,
    // the page is scrolled fast, or it is handed between going round freely and riding to a
    // slide's stage (where the shortest way round can flip sides).
    const scrollBoost = 1 + speed * 2;
    if (T < 1.35) phase = easeInOut(lap);
    else phase += (dt / shot.period) * scrollBoost;
    lastPeriod = shot.period / scrollBoost;
    const free = Math.PI / 2 - phase * TAU;
    const target = shot.jw > 0.5 ? stageAngle(journey.f) : free;
    if (T < 1.35) comet = free;
    else {
      const MAX_STEP = (dt / 1000) * 7;            // about one lap a second at most
      const d = angDiff(comet, target);
      comet += Math.max(-MAX_STEP, Math.min(MAX_STEP, d));
    }
    const ca = comet;
    lastCa = ca;
    // a request is served when the thread sweeps past it. Testing the whole arc it covered
    // since the last frame (not a small window around where it is now) means a slow frame or
    // a burst of speed can never make it jump over a request and leave it waiting forever.
    let swept = norm(prevCa - ca);
    if (swept > Math.PI) swept = 0;       // it moved backwards (the journey rewinding): nothing swept
    const passed = (a) => norm(prevCa - a) <= swept + 0.02 || norm(a - ca) < 0.03;
    prevCa = ca;
    cursor.position.set(Math.cos(ca) * R, Math.sin(ca) * R, 0);
    cursor.scale.setScalar(1 + memGlow * 0.8);
    const trailLen = T < 1.35 ? Math.min(1.25, phase * TAU) : 1.25;
    for (let i = 0; i < TRAIL; i++) {
      const a = ca + (i / TRAIL) * trailLen * (1 - shot.jw * 0.7);
      trailPos.set([Math.cos(a) * R, Math.sin(a) * R, 0], i * 3);
      const f = Math.pow(1 - i / TRAIL, 2.2) * (0.4 + 0.6 * power);
      trailCol.set([f, f * 0.98, f * 0.95], i * 3);
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;

    // stages: popped into place during the opening lap, lit as the thread passes; the
    // section's own stage wears a halo
    const jStage = Math.round(journey.f) % STAGES.length;
    const pulse = Math.sin(now / 300);
    stageNodes.forEach((s, i) => {
      const passing = norm(s.a - ca) < 0.5;
      if (passing && !wasPassing[i] && T > 1.35) host.dispatchEvent(new CustomEvent('stage', { detail: i }));
      wasPassing[i] = passing;
      const pop = T > 1.35 ? 1 : easeOutBack(clamp01((easeInOut(lap) - i / STAGES.length) * STAGES.length / 0.7));
      const focusW = Math.min(1, (shot.focusA === i ? 1 - shot.k : 0) + (shot.focusB === i ? shot.k : 0) + (i === jStage ? shot.jw : 0));
      s.m.material.color.copy(passing || focusW > 0.5 ? ORANGE : WHITE);
      s.m.scale.setScalar(Math.max(0.001, pop) * (1 + (passing ? 0.8 : 0) + focusW * 1.4 + (1 - grow) * 1.2));
      s.halo.material.opacity = focusW * (0.6 + 0.4 * pulse);
      s.halo.scale.setScalar(1 + focusW * 0.6 + 0.15 * pulse);
      const [x, y] = toScreen(s.m.getWorldPosition(tmp));
      setStyle(s.el, 'transform', `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px)`);
      s.el.classList.toggle('on', passing || focusW > 0.5);
      const introLabel = T < 3 ? clamp01(pop) * (1 - clamp01((T - 2.4) / 0.6)) : 0;
      setStyle(s.el, 'opacity', Math.max(shot.labels * grow, focusW * (1 - shot.jw), introLabel).toFixed(2));
    });
    flashes.forEach((f) => {
      const k = (now - f.t) / 700;
      f.m.material.opacity = k < 1 ? (1 - k) * 0.9 : 0;
      f.m.scale.setScalar(1 + k * 4);
    });

    // background traffic, once the opening has lit everything up
    if (T > 1.7 && power > 0.5 && now - lastSpawn > shot.spawn * (LITE ? 2.2 : 1)) { spawn(now); lastSpawn = now; }
    if (T > 1.7 && T < 1.75 && !reduced) for (let i = 0; i < (LITE ? 7 : 14); i++) spawn(now - i * 40); // a first wave of clients
    for (let i = 0; i < MAX; i++) {
      const q = P[i];
      let col = ORANGE, alpha = 0;
      ring.set(Math.cos(q.a) * R, Math.sin(q.a) * R, 0);
      if (q.s === 1) {
        const k = Math.min(1, (now - q.t) / 900);
        q.p.lerpVectors(q.from, loop.localToWorld(ring), 1 - Math.pow(1 - k, 3));
        alpha = k;
        if (k >= 1) { q.s = 2; q.t = now; }
      } else if (q.s === 2) {
        q.p.copy(loop.localToWorld(ring));
        alpha = 1;
        if (passed(q.a) || now - q.t > 9000) {
          if (q.cb) { const cb = q.cb; q.cb = null; q.s = 0; cb(); } // the visitor's PING: answered here
          else { q.s = 3; q.t = now; q.from.copy(q.p); }
        }
      } else if (q.s === 3) {
        const k = Math.min(1, (now - q.t) / 1100);
        q.p.lerpVectors(q.from, world.localToWorld(tmp.copy(clients[q.c])), k * k);
        col = BLUE; alpha = 1 - k * 0.6;
        if (k >= 1) q.s = 0;
      }
      if (q.s === 0) { pPos.set([0, 0, -999], i * 3); continue; }
      pPos.set([q.p.x, q.p.y, q.p.z], i * 3);
      pCol.set([col.r * alpha * power, col.g * alpha * power, col.b * alpha * power], i * 3);
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;

    // the visitor's orders
    for (let i = 0; i < OMAX; i++) {
      const q = O[i];
      let col = ORANGE, alpha = 0;
      ring.set(Math.cos(q.a) * R, Math.sin(q.a) * R, 0);
      if (q.s === 1) {
        const k = Math.min(1, (now - q.t) / 1000);
        q.p.lerpVectors(q.from, loop.localToWorld(ring), 1 - Math.pow(1 - k, 3));
        alpha = 0.4 + 0.6 * k;
        if (k >= 1) { q.s = 2; q.t = now; q.order.onArrive?.(); }
      } else if (q.s === 2) {
        q.p.copy(loop.localToWorld(ring));
        alpha = 0.75 + 0.25 * Math.sin(now / 160 + i);
        if (power > 0.6 && passed(q.a)) {
          flashAt(q.a, now);
          memGlow = 1;
          const reply = q.order.onServe?.() ?? '+OK';
          if (q.tag) { q.tag.textContent = reply; q.tag.classList.add('is-reply'); }
          q.s = 3; q.t = now; q.from.copy(q.p);
        }
      } else if (q.s === 3) {
        const k = Math.min(1, (now - q.t) / (q.tag ? 1800 : 1150)); // labelled answers fly slower, to be read
        q.p.lerpVectors(q.from, q.home, easeInOut(k));
        col = BLUE; alpha = 1;
        if (k >= 1) {
          q.s = 0; q.tag?.remove(); q.tag = null;
          const o = q.order; q.order = null; o.onReply?.();
        }
      }
      if (q.s === 0) { oPos.set([0, 0, -999], i * 3); continue; }
      const sz = q.order?.small ? 0.45 : 1;
      oPos.set([q.p.x, q.p.y, q.p.z], i * 3);
      oCol.set([col.r * alpha * sz, col.g * alpha * sz, col.b * alpha * sz], i * 3);
      if (q.tag) {
        const [x, y, vis] = toScreen(q.p);
        q.tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        q.tag.classList.toggle('is-left', x > W - 150); // near the right edge, the label sits on the orb's left
        q.tag.style.opacity = vis ? '1' : '0';
      }
    }
    oGeo.attributes.position.needsUpdate = true;
    oGeo.attributes.color.needsUpdate = true;

    if (LITE) renderer.render(scene, camera); else composer.render();
  };

  // compile every shader now, while the loader is still on screen, so nothing has to compile
  // mid-scroll the first time an effect appears (that is what caused the first-pass hitches)
  try { renderer.compile(scene, camera); if (LITE) renderer.render(scene, camera); else composer.render(); } catch (e) { /* the frame loop will compile instead */ }

  // one frame per animation tick; in reduced motion, redraw only when the page scrolls
  // while the film plays it covers the ring: leave the GPU to the video
  const loopFrame = (now) => { if (shotId !== 'film' || !root.classList.contains('reel-on')) frame(now); if (!document.hidden) raf = requestAnimationFrame(loopFrame); };
  if (reduced) {
    let t = performance.now();
    for (let i = 0; i < 120; i++) { t += 33; frame(t); }
    const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => frame(performance.now())); };
    addEventListener('scroll', redraw, { passive: true });
    addEventListener('resize', redraw);
  } else {
    raf = requestAnimationFrame(loopFrame);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(loopFrame); }
    });
  }
  return {
    remeasure: measure, fire, order,
    waiting: waitingOrders,
    // pull the plug: the world goes dark (memory and traffic), then comes back on
    setPower: (on) => { powerTarget = on ? 1 : 0; },
    glow: () => { memGlow = 1; },
  };
}
