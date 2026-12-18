// The film around the page: one 3D world of the event loop behind every section, a wheel of
// slides that turns with the ring, chapter title cards, a timecode and letterbox cuts between
// shots. Everything degrades to a still, readable page under prefers-reduced-motion, without
// WebGL, or on small screens.
import { CHAPTERS, SHOTS, STAGES } from './shots.js';
import { sound } from './sound.js';
import { startCursor } from './cursor.js';
import './explain.js'; // applies Simple or Engineer text before headlines are split
import { startDiner } from './diner.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(pointer: fine)').matches;
const root = document.documentElement;
const journey = { f: 0, v: 0 };   // shared with the 3D world: where the wheel is, and scroll speed (px/s)
let worldApi = null;

/* ------------------------------------------------------------ preloader and opening */
// The film page shows a loader that counts real work (fonts, the 3D module, its first
// frame); then the curtains part and the server's own startup line types out, in its real
// log format (server/Log.java), with "browser" in place of a pid: nothing here is a process.
let markLoaded = () => {};
const ready = new Promise((resolve) => {
  const pre = $('#preload');
  if (!pre) { root.classList.remove('is-loading'); resolve(); return; }
  const arc = $('#preloadArc'), num = $('#preloadN'), k = $('#preloadK'), head = $('#preloadHead');
  let target = 8, shown = 0, done = false;
  const steps = { fonts: 35, world: 40, frame: 17 };
  const bump = (name, label) => { target += steps[name]; steps[name] = 0; if (label) k.textContent = label; };
  document.fonts?.ready.then(() => bump('fonts', 'warming up the selector'));
  markLoaded = (name, label) => bump(name, label);
  const finish = () => {
    if (done) return;
    done = true;
    k.textContent = 'ready to accept connections';
    setTimeout(() => {
      root.classList.add('is-revealing');
      root.classList.remove('is-loading');
      resolve();
      setTimeout(() => root.classList.remove('is-revealing'), 1700);
    }, 380);
    setTimeout(() => pre.remove(), 1800);
  };
  // the count eases towards the work done so far, by elapsed time (frames may be throttled)
  let prev = performance.now();
  const tick = () => {
    const now = performance.now(), dt = now - prev; prev = now;
    shown += (Math.min(100, target) - shown) * (reduced ? 1 : 1 - Math.exp(-dt / 110));
    if (target >= 100 && 100 - shown < 0.6) shown = 100;
    const n = Math.round(shown);
    num.textContent = String(n).padStart(2, '0');
    arc.style.strokeDashoffset = String(100 - shown);
    if (head) { const a = (shown / 100) * Math.PI * 2; head.setAttribute('cx', (60 + 52 * Math.cos(a)).toFixed(2)); head.setAttribute('cy', (60 + 52 * Math.sin(a)).toFixed(2)); }
    if (n >= 100) finish(); else setTimeout(tick, 16);
  };
  tick();
  setTimeout(finish, 6000); // never hold the page hostage
});
// The opening: once the loader is done the 3D ring takes over from it (loop3d.js) and, when
// it has drawn itself into place, signals elzer0:reveal; the page's text then arrives.
// Without the 3D world, the text arrives straight away.
const reveal = new Promise((resolve) => {
  addEventListener('elzer0:reveal', resolve, { once: true });
  setTimeout(resolve, 6500); // never hold the text back for long
});
ready.then(() => {
  if (!$('#preload')) return; // only the film page has an opening
  root.classList.add('is-intro');
  if (!$('#world') || $('#world').classList.contains('no-gl') || reduced) setTimeout(() => dispatchEvent(new CustomEvent('elzer0:reveal')), 150);
});
reveal.then(() => root.classList.remove('is-intro'));
reveal.then(() => {
  const el = $('#boot');
  if (!el) return;
  const d = new Date(), pad = (n, w = 2) => String(n).padStart(w, '0');
  const line = `browser:M ${pad(d.getDate())} ${d.toLocaleString('en-GB', { month: 'short' })} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} * Ready to accept connections tcp on 127.0.0.1:6379`;
  if (reduced) { el.textContent = line; return; }
  let i = 0;
  const tick = () => { el.textContent = line.slice(0, i += 3); if (i < line.length) setTimeout(tick, 16); };
  setTimeout(tick, 700);
});

/* ------------------------------------------------------------ the world */
{
  const host = $('#world'), canvas = $('#loopGL');
  const hasGL = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
  if (host && canvas && hasGL) {
    import('./loop3d.js')
      .then((m) => {
        markLoaded('world', 'building the ring');
        const ld = $('#preload svg')?.getBoundingClientRect();
        const introFrom = ld && ld.width ? { r: (ld.width / 120) * 52, y: ld.top + ld.height / 2 } : null;
        worldApi = m.startWorld({ canvas, host, labels: $('#loopLabels'), reduced, journey, introFrom });
        window.__world = worldApi;
        dispatchEvent(new CustomEvent('elzer0:world', { detail: worldApi }));
        host.classList.add('has-gl');
        requestAnimationFrame(() => requestAnimationFrame(() => markLoaded('frame', 'first frame')));
      })
      .catch((e) => { console.warn('3D scene unavailable:', e); host.classList.add('no-gl'); markLoaded('world'); markLoaded('frame'); });
    host.addEventListener('stage', (e) => sound.stage(e.detail));
  } else if (host) { host.classList.add('no-gl'); markLoaded('world'); markLoaded('frame'); }
}

/* ------------------------------------------------------------ chapters, timecode, cuts */
{
  const ids = Object.keys(SHOTS).filter((id) => document.getElementById(id))
    .sort((x, y) => (document.getElementById(x).compareDocumentPosition(document.getElementById(y)) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const n = ids.length;
  // a title card on every chapter: number, and the stage of the loop it films
  ids.forEach((id, i) => {
    const head = $(`#${CSS.escape(id)} .sec__head`);
    if (!head) return;
    const stage = SHOTS[id].focus;
    const card = document.createElement('p');
    card.className = 'chap mono';
    card.innerHTML = `<span>CH ${String(i + 1).padStart(2, '0')}</span><b>${CHAPTERS[id]}</b>${stage >= 0 ? `<i>stage ${stage + 1} / ${STAGES.length}</i>` : ''}`;
    head.prepend(card);
  });

  const hud = $('#hud');
  window.__repaintHud = () => paint();
  let current = '';
  const tc = () => {
    // film time from scroll position, at 24 frames a second
    const frames = Math.floor(scrollY / 3), ff = frames % 24, s = Math.floor(frames / 24);
    const p = (x) => String(x).padStart(2, '0');
    return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`;
  };
  const paint = () => {
    if (!hud) return;
    const i = Math.max(0, ids.indexOf(current));
    hud.innerHTML = `<span class="hud__rec"></span>CH ${String(i + 1).padStart(2, '0')}/${String(n).padStart(2, '0')} <b>${CHAPTERS[current] || ''}</b> <span>${tc()}</span>`;
  };
  // the chapter is the last section whose top has passed the middle of the screen
  // (or the last one, at the very bottom of the page)
  const els = ids.map((id) => document.getElementById(id));
  const update = () => {
    let id = ids[0];
    els.forEach((el, i) => { if (el.getBoundingClientRect().top <= innerHeight / 2) id = ids[i]; });
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) id = ids[ids.length - 1];
    if (id !== current) {
      const first = !current;
      current = id;
      if (!first && !reduced) {
        sound.cut();
      }
    }
    paint();
  };
  update();
  let hudRaf = 0;
  addEventListener('scroll', () => { if (!hudRaf) hudRaf = requestAnimationFrame(() => { hudRaf = 0; update(); }); }, { passive: true });
}

/* ------------------------------------------------------------ the journey: a wheel on the loop */
{
  const sec = $('#loop'), track = $('#jTrack');
  if (sec && track) {
    const slides = $$('.slide', track);
    const steps = $$('#jSteps li');
    const bar = $('#jBar');
    const n = slides.length, slot = 360 / n;
    let active = -1, staticMode = false, raf = 0, radius = 0;

    // slide 02: the real RESP bytes of SET user:7 ada, one cell per byte
    const bytesEl = $('#jBytes');
    if (bytesEl) {
      const frame = '*3\r\n$3\r\nSET\r\n$6\r\nuser:7\r\n$3\r\nada\r\n';
      [...frame].forEach((ch, k) => {
        const b = document.createElement('span');
        b.className = 'byte-cell' + (ch === '\r' || ch === '\n' ? ' is-ctl' : /[*$]/.test(ch) ? ' is-mark' : '');
        b.textContent = ch === '\r' ? '\\r' : ch === '\n' ? '\\n' : ch;
        b.style.setProperty('--k', k);
        bytesEl.appendChild(b);
      });
      $('#jBytesCap').textContent = `${new TextEncoder().encode(frame).length} bytes in the query buffer`;
    }

    const setActive = (i) => {
      if (i === active) return;
      active = i;
      slides.forEach((s, k) => s.classList.toggle('is-active', k === i));
      steps.forEach((s, k) => { s.classList.toggle('on', k === i); s.classList.toggle('done', k < i); });
    };

    const layout = () => {
      raf = 0;
      staticMode = reduced || innerWidth < 860;
      sec.classList.toggle('is-static', staticMode);
      if (staticMode) {
        track.style.transform = '';
        slides.forEach((s) => { s.style.transform = ''; s.style.removeProperty('--ad'); });
        let best = 0, bestD = Infinity;
        slides.forEach((s, k) => { const r = s.getBoundingClientRect(); const d = Math.abs(r.top + r.height / 2 - innerHeight / 2); if (d < bestD) { bestD = d; best = k; } });
        setActive(best);
        journey.f = Math.min(best, STAGES.length);
        if (bar) bar.style.transform = `scaleX(${(best + 1) / n})`;
        return;
      }
      const r = sec.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
      // ease between slides so each one settles, then turns on
      const raw = p * (n - 1), base = Math.floor(raw), t = raw - base;
      const e = Math.min(1, Math.max(0, (t - 0.2) / 0.6));
      const f = Math.min(n - 1, base + e * e * (3 - 2 * e));
      journey.f = f;
      const w = slides[0].offsetWidth;
      radius = (w / 2) / Math.tan(Math.PI / n) * 1.12;
      track.style.transform = `translateZ(${(-radius).toFixed(1)}px) rotateY(${(-f * slot).toFixed(3)}deg)`;
      slides.forEach((s, k) => {
        let d = Math.abs(k - f); d = Math.min(d, n - d);
        s.style.transform = `rotateY(${(k * slot).toFixed(3)}deg) translateZ(${radius.toFixed(1)}px)`;
        s.style.setProperty('--ad', Math.min(2.5, d).toFixed(3));
      });
      setActive(Math.round(f));
      if (bar) bar.style.transform = `scaleX(${p.toFixed(4)})`;
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(layout); };
    addEventListener('scroll', schedule, { passive: true });
    addEventListener('resize', schedule);
    layout();

    steps.forEach((li, k) => {
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      const go = () => {
        if (staticMode) { slides[k].scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' }); return; }
        const top = sec.getBoundingClientRect().top + scrollY;
        const y = top + (k / (n - 1)) * (sec.offsetHeight - innerHeight) + 2;
        if (window.__lenis) window.__lenis.scrollTo(y, { duration: 1.6 }); else scrollTo({ top: y, behavior: reduced ? 'auto' : 'smooth' });
      };
      li.addEventListener('click', go);
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  }
}

/* ------------------------------------------------------------ tilt and light on cards */
if (fine && !reduced) {
  $$('.feat, .tiles > *, .spec-box, .anatomy > *, .trades > *').forEach((c) => {
    c.classList.add('tilt');
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      c.style.setProperty('--rx', ((0.5 - y) * 7).toFixed(2) + 'deg');
      c.style.setProperty('--ry', ((x - 0.5) * 9).toFixed(2) + 'deg');
      c.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
      c.style.setProperty('--my', (y * 100).toFixed(1) + '%');
    });
    c.addEventListener('pointerleave', () => { c.style.setProperty('--rx', '0deg'); c.style.setProperty('--ry', '0deg'); });
  });
  $$('.btn').forEach((b) => {
    b.addEventListener('pointermove', (e) => {
      const r = b.getBoundingClientRect();
      b.style.translate = `${((e.clientX - r.left) / r.width - 0.5) * 8}px ${((e.clientY - r.top) / r.height - 0.5) * 6}px`;
    });
    b.addEventListener('pointerleave', () => { b.style.translate = ''; });
  });
}

/* ------------------------------------------------------------ scroll speed is load */
{
  let y = scrollY, t = performance.now();
  addEventListener('scroll', () => {
    const now = performance.now(), dt = Math.max(8, now - t);
    journey.v = ((scrollY - y) / dt) * 1000;
    y = scrollY; t = now;
  }, { passive: true });
  const decay = () => { journey.v *= 0.86; requestAnimationFrame(decay); };
  if (!reduced) requestAnimationFrame(decay);
}

/* ------------------------------------------------------------ the cursor */
// A liquid drop with a tapering tail, on one canvas (see cursor.js). Mouse and trackpad only.
if (fine && !reduced) startCursor();

/* ------------------------------------------------------------ click to PING */
// A click sends PING: a small label floats up where you clicked, the request flies into the
// 3D loop and waits on the ring, and when the thread serves it +PONG appears at the same
// spot. Text only: no rings, and nothing flies back towards the pointer.
if (fine && !reduced) {
  const label = (x, y, text, cls) => {
    const el = document.createElement('span');
    el.className = `ping-label mono ${cls}`;
    el.setAttribute('aria-hidden', 'true');
    el.textContent = text;
    el.style.left = x + 'px'; el.style.top = y + 'px';
    document.body.appendChild(el);
    el.addEventListener('animationend', () => el.remove(), { once: true });
  };
  addEventListener('click', (e) => {
    // clicks that do something else (links, buttons, fields, the simulations) stay plain
    if (e.target.closest('a, button, summary, input, textarea, select, label, [role="button"], [role="tab"], .hterm, .term, .console, .cref, .stream, .lab, .blpop, .aof, .archmap, .bench')) return;
    const x = e.clientX, y = e.clientY;
    label(x, y, 'PING', 'ping-label--req');
    sound.ping();
    const reply = () => { sound.pong(); label(x, y, '+PONG', 'ping-label--rep'); };
    if (!(worldApi && worldApi.fire(x, y, reply))) setTimeout(reply, 600);
  });
}

/* ------------------------------------------------------------ choreographed type */
// Chapter headlines are split into letters that rise into place, staggered, each time the
// chapter comes into view.
{
  const split = (el) => {
    el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
    let i = 0;
    const walk = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((word) => {
            if (!word) return;
            if (/^\s+$/.test(word)) { frag.append(' '); return; }
            const w = document.createElement('span');
            w.className = 'w';
            w.setAttribute('aria-hidden', 'true');
            [...word].forEach((ch) => {
              const c = document.createElement('span');
              c.className = 'c';
              c.textContent = ch;
              c.style.setProperty('--i', i++);
              w.append(c);
            });
            frag.append(w);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && n.tagName !== 'BR') walk(n);
      });
    };
    walk(el);
  };
  const els = $$('[data-split]');
  els.forEach(split);
  // switching Simple / Engineer rewrites headlines: split them again and let them rise in
  addEventListener('elzer0:mode', () => els.forEach((el) => {
    el.classList.toggle('in', false);
    split(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  }));
  if (reduced) els.forEach((el) => el.classList.add('in'));
  else {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle('in', e.isIntersecting)),
      { threshold: 0.35 });
    ready.then(() => els.forEach((el) => io.observe(el)));
  }
}

/* ------------------------------------------------------------ smooth, weighted scrolling */
// Inertial scrolling (Lenis) on mouse and trackpad; native scrolling on touch and under
// reduced motion. Scroll areas inside the page keep their own native scrolling.
if (fine && !reduced) {
  import('https://cdn.jsdelivr.net/npm/lenis@1.1.20/dist/lenis.mjs').then(({ default: Lenis }) => {
    const scrollsItself = (node) => {
      for (let n = node; n && n !== document.body; n = n.parentElement) {
        if (n.nodeType !== 1) continue;
        const st = getComputedStyle(n);
        if (/(auto|scroll)/.test(st.overflowY + st.overflowX) && (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1)) return true;
      }
      return false;
    };
    const lenis = new Lenis({ lerp: 0.085, wheelMultiplier: 0.9, prevent: scrollsItself });
    window.__lenis = lenis;
    root.classList.add('lenis-on');
    const raf = (t) => { lenis.raf(t); requestAnimationFrame(raf); };
    requestAnimationFrame(raf);
    // in-page links glide
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a || a.getAttribute('href').length < 2) return;
      const t = document.querySelector(a.getAttribute('href'));
      if (!t) return;
      e.preventDefault();
      lenis.scrollTo(t, { offset: -60, duration: 1.6 });
      history.pushState(null, '', a.getAttribute('href'));
    });
  }).catch((e) => console.warn('Smooth scrolling unavailable:', e));
}

/* ------------------------------------------------------------ sound toggle */
{
  const btn = $('#sound');
  if (btn) {
    const paintBtn = () => { btn.setAttribute('aria-pressed', String(sound.on)); btn.classList.toggle('is-on', sound.on); };
    const toggle = async () => { await sound.set(!sound.on); paintBtn(); };
    btn.addEventListener('click', toggle);
    addEventListener('keydown', (e) => {
      if ((e.key === 'm' || e.key === 'M') && !e.target.closest('input, textarea, select, [contenteditable]')) toggle();
    });
    // a visitor who turned sound on before gets it back at their first interaction
    if (sound.wanted()) addEventListener('pointerdown', () => { if (!sound.on) toggle(); }, { once: true });
    const feed = () => { sound.speed(journey.speed || 0); requestAnimationFrame(feed); };
    requestAnimationFrame(feed);
  }
}

/* ------------------------------------------------------------ the restaurant */
startDiner();
