// The hero scene: ElZer0's event loop in 3D.
// One bright cursor (the single command thread) sweeps round the ring. Clients on the outer
// shell send requests (orange) that land on the ring and wait; when the cursor passes them they
// are served and fly home as replies (blue). Nothing here is measured data: it is a picture of
// how the server is built, one thread serving every client in turn.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function startLoop3D({ canvas, host, labels, reduced }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 0, 10.5);

  const world = new THREE.Group();   // parallax + scroll
  const loop = new THREE.Group();    // the ring plane
  world.add(loop);
  scene.add(world);
  loop.rotation.x = -1.08;

  const R = 2.7;
  const ORANGE = new THREE.Color('#ff6a2b');
  const BLUE = new THREE.Color('#5aa2ff');
  const WHITE = new THREE.Color('#eef1f6');

  // the ring: a fine solid line, plus a wider faint band
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.01, 8, 256),
    new THREE.MeshBasicMaterial({ color: 0xc9d1e0, transparent: true, opacity: 0.85 }));
  loop.add(ring);
  const band = new THREE.Mesh(new THREE.RingGeometry(R - 0.22, R + 0.22, 256),
    new THREE.MeshBasicMaterial({ color: 0x1b2130, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
  loop.add(band);
  // tick marks round the ring, like a dial
  {
    const pts = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2, l = i % 20 === 0 ? 0.32 : i % 5 === 0 ? 0.16 : 0.07;
      pts.push(new THREE.Vector3(Math.cos(a) * (R + 0.26), Math.sin(a) * (R + 0.26), 0));
      pts.push(new THREE.Vector3(Math.cos(a) * (R + 0.26 + l), Math.sin(a) * (R + 0.26 + l), 0));
    }
    loop.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x3a4357, transparent: true, opacity: 0.9 })));
  }

  // the six stages of one iteration, in the order RedisServer runs them
  const STAGES = ['select()', 'read', 'parse', 'execute', 'aof flush', 'write'];
  const stageAngle = (i) => Math.PI / 2 - (i / STAGES.length) * Math.PI * 2; // clockwise from the top
  const stageNodes = STAGES.map((name, i) => {
    const a = stageAngle(i);
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 16), new THREE.MeshBasicMaterial({ color: WHITE }));
    m.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    loop.add(m);
    const el = document.createElement('span');
    el.className = 'gl-label';
    el.innerHTML = `<b>${String(i + 1).padStart(2, '0')}</b>${name}`;
    labels.appendChild(el);
    return { m, el, a };
  });

  // the thread: a comet with a fading trail
  const TRAIL = 70;
  const cursor = new THREE.Mesh(new THREE.SphereGeometry(0.09, 24, 24), new THREE.MeshBasicMaterial({ color: WHITE }));
  loop.add(cursor);
  const trailPos = new Float32Array(TRAIL * 3), trailCol = new Float32Array(TRAIL * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  loop.add(new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending })));

  // clients on a shell around the ring
  const CLIENTS = 46;
  const clients = [];
  {
    const pos = new Float32Array(CLIENTS * 3);
    for (let i = 0; i < CLIENTS; i++) {
      const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, r = 5.2 + Math.random() * 1.6;
      const s = Math.sqrt(1 - u * u);
      const v = new THREE.Vector3(s * Math.cos(t) * r, s * Math.sin(t) * r * 0.62, u * r * 0.7);
      clients.push(v);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    world.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8b95aa, size: 0.07, sizeAttenuation: true, transparent: true, opacity: 0.85 })));
  }

  // faint dust: keys resting in memory
  {
    const N = 900, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * (R - 0.35);
      pos.set([Math.cos(a) * r, Math.sin(a) * r, (Math.random() - 0.5) * 0.25], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    loop.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x46506a, size: 0.025, transparent: true, opacity: 0.7 })));
  }

  // requests and replies: one pool of particles in world space
  const MAX = 260;
  const pPos = new Float32Array(MAX * 3), pCol = new Float32Array(MAX * 3);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.11, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(pts); // positions are written in world space
  // state: 0 free, 1 flying in, 2 waiting on the ring, 3 flying home
  const P = Array.from({ length: MAX }, () => ({ s: 0, t: 0, a: 0, c: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), p: new THREE.Vector3() }));

  const ringPointWorld = (a, out) => {
    out.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    return loop.localToWorld(out);
  };
  const tmp = new THREE.Vector3();
  const spawn = (now) => {
    const q = P.find((x) => x.s === 0);
    if (!q) return;
    q.s = 1; q.t = now; q.c = (Math.random() * CLIENTS) | 0;
    q.a = Math.random() * Math.PI * 2;
    world.localToWorld(q.from.copy(clients[q.c]));
  };

  // post: bloom makes the thread and the traffic glow
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.5, 0.12);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // size: the ring sits to the right on wide screens, behind the copy on narrow ones
  let W = 1, H = 1, wide = true;
  const resize = () => {
    W = host.clientWidth; H = host.clientHeight;
    wide = W > 900;
    renderer.setSize(W, H, false);
    composer.setSize(W, H);
    bloom.setSize(W, H);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    world.position.x = wide ? Math.min(3.3, (W / H) * 1.6) : 0;
    world.position.y = wide ? 0.35 : 0.6;
    world.scale.setScalar(wide ? 0.84 : 0.8);
  };
  resize();
  new ResizeObserver(resize).observe(host);

  // input: pointer parallax, and scroll flies the camera through the ring
  let px = 0, py = 0, tx = 0, ty = 0, scrollP = 0;
  host.addEventListener('pointermove', (e) => {
    const r = host.getBoundingClientRect();
    tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
  });
  host.addEventListener('pointerleave', () => { tx = 0; ty = 0; });
  const onScroll = () => {
    const r = host.getBoundingClientRect();
    scrollP = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height)));
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const PERIOD = 4200; // ms per trip round the loop (a picture, not a measurement)
  let last = performance.now(), lastSpawn = 0, running = true, visible = true, raf = 0;
  const v2 = new THREE.Vector3();

  const frame = (now) => {
    const dt = Math.min(64, now - last); last = now;
    px += (tx - px) * 0.05; py += (ty - py) * 0.05;
    world.rotation.y = px * 0.22;
    world.rotation.x = py * 0.12;
    camera.position.z = 10.5 - scrollP * 7.2;
    camera.position.y = scrollP * 1.4;
    loop.rotation.x = -1.08 + scrollP * 0.75;
    camera.lookAt(0, scrollP * 0.6, 0);
    world.updateMatrixWorld(true);

    // the thread's position: angle decreases, so it travels clockwise through the stages
    const ca = Math.PI / 2 - ((now % PERIOD) / PERIOD) * Math.PI * 2;
    cursor.position.set(Math.cos(ca) * R, Math.sin(ca) * R, 0);
    for (let i = 0; i < TRAIL; i++) {
      const a = ca + (i / TRAIL) * 1.25;
      trailPos.set([Math.cos(a) * R, Math.sin(a) * R, 0], i * 3);
      const f = Math.pow(1 - i / TRAIL, 2.2);
      trailCol.set([f, f * 0.98, f * 0.95], i * 3);
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;

    // stage labels light up as the thread passes
    const norm = (a) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    stageNodes.forEach((s, i) => {
      const d = norm(s.a - ca);
      const hot = d < 0.5;
      s.m.material.color.copy(hot ? ORANGE : WHITE);
      s.m.scale.setScalar(hot ? 1.8 : 1);
      s.m.getWorldPosition(v2);
      v2.project(camera);
      const x = (v2.x * 0.5 + 0.5) * W, y = (-v2.y * 0.5 + 0.5) * H;
      s.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      s.el.classList.toggle('on', hot);
      s.el.style.opacity = String(Math.max(0, 1 - scrollP * 2.2));
      if (i === 0) host.style.setProperty('--gl-scroll', scrollP.toFixed(3));
    });

    // traffic
    if (now - lastSpawn > 70) { spawn(now); lastSpawn = now; }
    for (let i = 0; i < MAX; i++) {
      const q = P[i];
      let col = ORANGE, alpha = 0;
      if (q.s === 1) {
        const k = Math.min(1, (now - q.t) / 900), e = 1 - Math.pow(1 - k, 3);
        ringPointWorld(q.a, q.to);
        q.p.lerpVectors(q.from, q.to, e);
        alpha = k;
        if (k >= 1) { q.s = 2; q.t = now; }
      } else if (q.s === 2) {
        ringPointWorld(q.a, q.p);
        alpha = 1;
        // served when the thread sweeps over it
        const d = norm(q.a - ca);
        if (d < 0.09) { q.s = 3; q.t = now; q.from.copy(q.p); }
      } else if (q.s === 3) {
        const k = Math.min(1, (now - q.t) / 1100), e = k * k;
        q.p.lerpVectors(q.from, world.localToWorld(tmp.copy(clients[q.c])), e);
        col = BLUE; alpha = 1 - k * 0.6;
        if (k >= 1) q.s = 0;
      }
      if (q.s === 0) { pPos.set([0, 0, -999], i * 3); continue; }
      pPos.set([q.p.x, q.p.y, q.p.z], i * 3);
      pCol.set([col.r * alpha, col.g * alpha, col.b * alpha], i * 3);
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;

    composer.render();
    if (running && visible && !reduced) raf = requestAnimationFrame(frame);
  };

  // run only while the hero is on screen and the tab is visible
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !reduced) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); }
  }).observe(host);
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running && visible && !reduced) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); }
  });

  if (reduced) {
    // a still picture: let the traffic settle, then draw once (and again on resize)
    let t = performance.now();
    for (let i = 0; i < 120; i++) { t += 33; lastSpawn = 0; last = t; frame(t); }
    new ResizeObserver(() => frame(performance.now())).observe(host);
  } else {
    raf = requestAnimationFrame(frame);
  }
  return true;
}
