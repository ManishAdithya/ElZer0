// The world behind the whole page: ElZer0's event loop in 3D, filmed as one continuous shot.
//
// One bright comet (the single command thread) sweeps round a ring past the six stages
// RedisServer runs in every iteration. Clients send requests (orange) that land on the ring
// and wait until the thread passes, then fly home as replies (blue). Every section of the
// page is a camera shot of this one world, framed on the stage that section is about, and
// scrolling moves the camera from shot to shot. Nothing here is measured data: speeds and
// traffic are a picture of how the server is built.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RGBShiftShader } from 'three/addons/shaders/RGBShiftShader.js';
import { STAGES, SHOTS, stageAngle, spinFor } from './shots.js';

const TAU = Math.PI * 2;

export function startWorld({ canvas, host, labels, reduced, journey }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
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

  loop.add(new THREE.Mesh(new THREE.TorusGeometry(R, 0.01, 8, 256),
    new THREE.MeshBasicMaterial({ color: 0xc9d1e0, transparent: true, opacity: 0.85 })));
  loop.add(new THREE.Mesh(new THREE.RingGeometry(R - 0.22, R + 0.22, 256),
    new THREE.MeshBasicMaterial({ color: 0x1b2130, transparent: true, opacity: 0.35, side: THREE.DoubleSide })));
  {
    const pts = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * TAU, l = i % 20 === 0 ? 0.32 : i % 5 === 0 ? 0.16 : 0.07;
      pts.push(new THREE.Vector3(Math.cos(a) * (R + 0.26), Math.sin(a) * (R + 0.26), 0));
      pts.push(new THREE.Vector3(Math.cos(a) * (R + 0.26 + l), Math.sin(a) * (R + 0.26 + l), 0));
    }
    loop.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x3a4357, transparent: true, opacity: 0.9 })));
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

  const CLIENTS = 46, clients = [];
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
    world.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8b95aa, size: 0.07, transparent: true, opacity: 0.85 })));
  }

  // keys resting in memory, inside the ring
  const DUST = 900;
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
  scene.add(new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.11, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
  const P = Array.from({ length: MAX }, () => ({ s: 0, t: 0, a: 0, c: 0, from: new THREE.Vector3(), p: new THREE.Vector3(), home: null, cb: null }));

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
  const measure = () => {
    W = innerWidth; H = innerHeight; wide = W > 900;
    renderer.setSize(W, H, false);
    composer.setSize(W, H);
    bloom.setSize(W, H);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    anchors = sections.map((s) => ({ id: s.id, top: s.getBoundingClientRect().top + scrollY - H * 0.5 })).sort((x, y) => x.top - y.top);
    anchors[0].top = -Infinity;
  };
  measure();
  addEventListener('resize', measure);
  new ResizeObserver(measure).observe(document.body);

  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  const resolve = (shot) => ({ ...shot,
    x: shot.x === 'hero' ? (wide ? Math.min(3.3, (W / H) * 1.6) : 0) : shot.x,
    scale: shot.x === 'hero' && !wide ? 0.8 : shot.scale,
    spin: shot.journey ? spinFor(journey.f) : shot.spin ?? 0 });
  // the blended shot for the current scroll position
  const currentShot = () => {
    const y = scrollY;
    let i = 0;
    while (i < anchors.length - 1 && anchors[i + 1].top <= y) i++;
    const a = resolve(SHOTS[anchors[i].id]);
    const next = anchors[i + 1];
    let k = 0, b = a;
    if (next) {
      const from = Math.max(anchors[i].top, next.top - H * 0.9);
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
    };
  };

  // ---------------------------------------------------------------- input
  let px = 0, py = 0, tx = 0, ty = 0;
  addEventListener('pointermove', (e) => { tx = (e.clientX / W - 0.5) * 2; ty = (e.clientY / H - 0.5) * 2; }, { passive: true });

  const norm = (a) => ((a % TAU) + TAU) % TAU;
  const angDiff = (a, b) => { let d = norm(b - a); if (d > Math.PI) d -= TAU; return d; };
  const tmp = new THREE.Vector3(), v2 = new THREE.Vector3(), ring = new THREE.Vector3(), look = new THREE.Vector3();
  const start = performance.now();
  let introStart = start;
  let last = start, lastSpawn = 0, phase = 0, raf = 0, shotId = '', lastCa = Math.PI / 2, speed = 0;
  const spawn = (now) => {
    const q = P.find((x) => x.s === 0);
    if (!q) return;
    q.s = 1; q.t = now; q.c = (Math.random() * CLIENTS) | 0; q.a = Math.random() * TAU;
    q.home = null; q.cb = null;
    world.localToWorld(q.from.copy(clients[q.c]));
  };
  // the visitor as a client: a request from a point on the screen, answered back to it
  const fire = (clientX, clientY, onReply) => {
    const q = P.find((x) => x.s === 0);
    if (!q) return false;
    const ndc = new THREE.Vector3((clientX / W) * 2 - 1, -(clientY / H) * 2 + 1, 0.5).unproject(camera);
    const dir = ndc.sub(camera.position).normalize();
    q.s = 1; q.t = performance.now(); q.c = 0;
    q.a = lastCa - 2.2; // lands ahead of the thread, which serves it moments after it arrives
    q.from.copy(camera.position).addScaledVector(dir, 4);
    q.home = q.from.clone();
    q.cb = onReply;
    return true;
  };

  const frame = (now) => {
    const dt = Math.min(64, now - last); last = now;
    const shot = currentShot();
    // scroll speed is load: the thread spins up and the picture splits (the framing never changes)
    speed += (Math.min(1, Math.abs(journey.v || 0) / 4000) - speed) * 0.12;
    journey.speed = speed;
    rgb.uniforms.amount.value = speed * 0.0045;
    bloom.strength = 0.75 + speed * 0.7;
    if (shot.id !== shotId) { shotId = shot.id; host.dispatchEvent(new CustomEvent('shot', { detail: shot.id })); }

    // opening: dolly in from far away on first load
    if (document.documentElement.classList.contains('is-loading')) introStart = now; // the dolly waits for the preloader
    const intro = reduced ? 1 : Math.min(1, (now - introStart) / 2600);
    const ie = 1 - Math.pow(1 - intro, 4);

    px += (tx - px) * 0.05; py += (ty - py) * 0.05;
    world.position.set(shot.x, shot.lift, 0);
    world.scale.setScalar(shot.scale);
    world.rotation.set(py * 0.1, px * 0.18, 0);
    loop.rotation.x = shot.tilt;
    loop.rotation.z = shot.spin;
    camera.position.set(shot.cam[0], shot.cam[1], shot.cam[2] + (1 - ie) * 26);
    camera.lookAt(look.set(shot.look[0], shot.look[1], shot.look[2]));
    world.updateMatrixWorld(true);
    host.style.setProperty('--dim', shot.dim.toFixed(3));
    host.style.setProperty('--shade-l', shot.shadeL.toFixed(3));
    host.style.setProperty('--intro', ie.toFixed(3));

    // the thread: free-running, except in the journey where it rides to the slide's stage
    phase += (dt / shot.period) * (1 + speed * 5);
    const free = Math.PI / 2 - phase * TAU;
    const ca = free + angDiff(free, stageAngle(journey.f)) * shot.jw;
    lastCa = ca;
    cursor.position.set(Math.cos(ca) * R, Math.sin(ca) * R, 0);
    for (let i = 0; i < TRAIL; i++) {
      const a = ca + (i / TRAIL) * 1.25 * (1 - shot.jw * 0.7);
      trailPos.set([Math.cos(a) * R, Math.sin(a) * R, 0], i * 3);
      const f = Math.pow(1 - i / TRAIL, 2.2);
      trailCol.set([f, f * 0.98, f * 0.95], i * 3);
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;

    // stages: lit as the thread passes; the section's own stage wears a halo
    const jStage = Math.round(journey.f) % STAGES.length;
    const pulse = Math.sin(now / 300);
    stageNodes.forEach((s, i) => {
      const passing = norm(s.a - ca) < 0.5;
      if (passing && !wasPassing[i]) host.dispatchEvent(new CustomEvent('stage', { detail: i }));
      wasPassing[i] = passing;
      const focusW = Math.min(1, (shot.focusA === i ? 1 - shot.k : 0) + (shot.focusB === i ? shot.k : 0) + (i === jStage ? shot.jw : 0));
      s.m.material.color.copy(passing || focusW > 0.5 ? ORANGE : WHITE);
      s.m.scale.setScalar(1 + (passing ? 0.8 : 0) + focusW * 1.4);
      s.halo.material.opacity = focusW * (0.6 + 0.4 * pulse);
      s.halo.scale.setScalar(1 + focusW * 0.6 + 0.15 * pulse);
      s.m.getWorldPosition(v2).project(camera);
      const x = (v2.x * 0.5 + 0.5) * W, y = (-v2.y * 0.5 + 0.5) * H;
      s.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      s.el.classList.toggle('on', passing || focusW > 0.5);
      s.el.style.opacity = String(Math.max(shot.labels, focusW * (1 - shot.jw)) * ie);
    });
    dustMat.opacity = 0.7 + 0.25 * Math.sin(now / 900);

    // traffic
    if (now - lastSpawn > shot.spawn) { spawn(now); lastSpawn = now; }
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
        if (norm(q.a - ca) < 0.09 || now - q.t > 9000) {
          if (q.cb) { const cb = q.cb; q.cb = null; q.s = 0; cb(); } // the visitor's PING: answered here, no flight back
          else { q.s = 3; q.t = now; q.from.copy(q.p); }
        }
      } else if (q.s === 3) {
        const k = Math.min(1, (now - q.t) / 1100);
        q.p.lerpVectors(q.from, q.home || world.localToWorld(tmp.copy(clients[q.c])), k * k);
        col = BLUE; alpha = q.home ? 1 : 1 - k * 0.6;
        if (k >= 1) { q.s = 0; if (q.cb) { const cb = q.cb; q.cb = null; cb(); } }
      }
      if (q.s === 0) { pPos.set([0, 0, -999], i * 3); continue; }
      pPos.set([q.p.x, q.p.y, q.p.z], i * 3);
      pCol.set([col.r * alpha, col.g * alpha, col.b * alpha], i * 3);
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;

    composer.render();
  };

  // one frame per animation tick; in reduced motion, redraw only when the page scrolls
  const loopFrame = (now) => { frame(now); if (!document.hidden) raf = requestAnimationFrame(loopFrame); };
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
  return { remeasure: measure, fire };
}
