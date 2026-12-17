// Motion for the event-loop design: the 3D hero, the pinned journey round the loop,
// tilt on cards and magnetic buttons. Everything degrades to a still, readable page
// under prefers-reduced-motion, without WebGL, or on small screens.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(pointer: fine)').matches;

/* ------------------------------------------------------------ boot line */
// The server's own startup line, in its real log format (see server/Log.java), with
// "browser" in place of the pid because nothing here is a real process.
{
  const el = $('#boot');
  if (el) {
    const d = new Date();
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const mon = d.toLocaleString('en-GB', { month: 'short' });
    const line = `browser:M ${pad(d.getDate())} ${mon} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} * Ready to accept connections tcp on 127.0.0.1:6379`;
    if (reduced) el.textContent = line;
    else {
      let i = 0;
      const tick = () => { el.textContent = line.slice(0, i += 3); if (i < line.length) setTimeout(tick, 16); };
      setTimeout(tick, 250);
    }
  }
}

/* ------------------------------------------------------------ 3D hero */
{
  const host = $('#heroStage'), canvas = $('#loopGL');
  const hero = $('.hero');
  const hasGL = (() => {
    try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
  })();
  if (host && canvas && hasGL) {
    import('./loop3d.js')
      .then((m) => { m.startLoop3D({ canvas, host, labels: $('#loopLabels'), reduced }); hero.classList.add('has-gl'); })
      .catch((e) => { console.warn('3D scene unavailable:', e); hero.classList.add('no-gl'); });
  } else if (hero) {
    hero.classList.add('no-gl');
  }
}

/* ------------------------------------------------------------ the journey */
{
  const sec = $('#loop'), track = $('#jTrack');
  if (sec && track) {
    const slides = $$('.slide', track);
    const steps = $$('#jSteps li');
    const bar = $('#jBar');
    const n = slides.length;
    let active = -1, staticMode = false, raf = 0;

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
        slides.forEach((s) => { s.style.removeProperty('--d'); s.style.removeProperty('--ad'); });
        // in the stacked layout, the slide nearest the middle of the screen is active
        let best = 0, bestD = Infinity;
        slides.forEach((s, k) => { const r = s.getBoundingClientRect(); const d = Math.abs(r.top + r.height / 2 - innerHeight / 2); if (d < bestD) { bestD = d; best = k; } });
        setActive(best);
        if (bar) bar.style.transform = `scaleX(${(best + 1) / n})`;
        return;
      }
      const r = sec.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
      const f = p * (n - 1);
      const step = slides[0].offsetWidth + parseFloat(getComputedStyle(track).columnGap || '0');
      track.style.transform = `translate3d(${(-f * step).toFixed(1)}px, 0, 0)`;
      slides.forEach((s, k) => {
        const d = k - f;
        s.style.setProperty('--d', d.toFixed(3));
        s.style.setProperty('--ad', Math.min(2, Math.abs(d)).toFixed(3));
        s.classList.toggle('is-rest', Math.abs(d) < 0.02); // flat at rest, so text stays crisp
      });
      setActive(Math.round(f));
      if (bar) bar.style.transform = `scaleX(${p.toFixed(4)})`;
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(layout); };
    addEventListener('scroll', schedule, { passive: true });
    addEventListener('resize', schedule);
    layout();

    // clicking a step jumps to that slide
    steps.forEach((li, k) => {
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      const go = () => {
        if (staticMode) { slides[k].scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' }); return; }
        const top = sec.getBoundingClientRect().top + scrollY;
        scrollTo({ top: top + (k / (n - 1)) * (sec.offsetHeight - innerHeight) + 2, behavior: reduced ? 'auto' : 'smooth' });
      };
      li.addEventListener('click', go);
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  }
}

/* ------------------------------------------------------------ tilt and light on cards */
if (fine && !reduced) {
  const cards = $$('.feat, .tiles > *, .spec-box, .anatomy > *, .trades > *');
  cards.forEach((c) => {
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

  // buttons lean towards the pointer
  $$('.btn').forEach((b) => {
    b.addEventListener('pointermove', (e) => {
      const r = b.getBoundingClientRect();
      b.style.translate = `${((e.clientX - r.left) / r.width - 0.5) * 8}px ${((e.clientY - r.top) / r.height - 0.5) * 6}px`;
    });
    b.addEventListener('pointerleave', () => { b.style.translate = ''; });
  });
}
