// The cursor: a liquid drop with a tapering tail, drawn on one canvas.
//
// Design rules, so it cannot glitch:
// - One fixed canvas, redrawn every frame. No DOM per drop, no SVG filter, no CSS transitions.
// - The head is the pointer position itself, never eased, so it never lags or jumps.
// - The tail is a chain of points; each eases towards the one before it with an exponential
//   factor computed from the real frame time (1 - e^(-dt/tau)), which cannot overshoot or
//   oscillate whatever the frame rate.
// - The tail is drawn as a single filled, tapered shape (no overlapping strokes), so it has
//   no seams, never splits into separate circles and is never clipped.
// - One visibility value (0..1) fades the whole cursor in and out: hidden until the pointer
//   first moves, while the film loads, outside the window, over text fields (native text
//   cursor) and over controls (native hand pointer).
// - Re-entering the window resets the whole chain to the pointer, so nothing slides in.

export function startCursor({ color = '#ff6a2b' } = {}) {
  const root = document.documentElement;
  const canvas = document.createElement('canvas');
  canvas.className = 'cursor-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  root.classList.add('has-cur');

  const N = 14;            // points in the tail
  const TAU = 0.022;       // seconds: how loosely each point follows the one ahead
  const HEAD = 7;          // head radius in px
  const pts = Array.from({ length: N }, () => ({ x: 0, y: 0 }));
  let px = 0, py = 0, seen = false, inside = true, hot = false, text = false, down = false;
  let vis = 0, press = 0, W = 0, H = 0, dpr = 1, dirty = null;

  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  };
  resize();
  addEventListener('resize', resize);

  const reset = () => pts.forEach((p) => { p.x = px; p.y = py; });
  const HOT = 'a, button, summary, [role="button"], [role="tab"], label, .chip, .seg, .archmap__node';
  const TEXT = 'input, textarea, select, [contenteditable="true"]';

  addEventListener('pointermove', (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    px = e.clientX; py = e.clientY;
    const t = e.target instanceof Element ? e.target : null;
    // the video's own controls use the normal pointer
    if (t?.closest('video')) { inside = false; hot = text = false; root.classList.remove('cur-hot', 'cur-text'); return; }
    if (!seen || !inside) { seen = true; inside = true; reset(); }
    hot = !!t?.closest(HOT);
    text = !!t?.closest(TEXT);
    root.classList.toggle('cur-hot', hot);
    root.classList.toggle('cur-text', text);
  }, { passive: true });
  document.documentElement.addEventListener('mouseleave', () => { inside = false; });
  addEventListener('blur', () => { inside = false; });
  addEventListener('pointerdown', (e) => { if (!e.pointerType || e.pointerType === 'mouse') down = true; });
  addEventListener('pointerup', () => { down = false; });

  // the tail's outline: offset each point sideways by its radius, down one side and back up
  // the other, then fill once
  const radius = (i) => HEAD * (1 - i / N) ** 1.15 * (1 - press * 0.35);
  const drawTail = () => {
    const left = [], right = [];
    for (let i = 0; i < N; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N - 1, i + 1)];
      let nx = -(b.y - a.y), ny = b.x - a.x;
      const len = Math.hypot(nx, ny) || 1;
      nx /= len; ny /= len;
      const r = radius(i);
      left.push([pts[i].x + nx * r, pts[i].y + ny * r]);
      right.push([pts[i].x - nx * r, pts[i].y - ny * r]);
    }
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < N; i++) {
      const mx = (left[i - 1][0] + left[i][0]) / 2, my = (left[i - 1][1] + left[i][1]) / 2;
      ctx.quadraticCurveTo(left[i - 1][0], left[i - 1][1], mx, my);
    }
    ctx.lineTo(pts[N - 1].x, pts[N - 1].y);
    for (let i = N - 1; i > 0; i--) {
      const mx = (right[i][0] + right[i - 1][0]) / 2, my = (right[i][1] + right[i - 1][1]) / 2;
      ctx.quadraticCurveTo(right[i][0], right[i][1], mx, my);
    }
    ctx.closePath();
    ctx.fill();
  };

  let prev = performance.now();
  const frame = (now) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000)); prev = now;
    // visibility and press both ease by time, never by CSS
    const want = seen && inside && !hot && !text && !root.classList.contains('is-loading') ? 1 : 0;
    vis += (want - vis) * (1 - Math.exp(-dt / 0.06));
    press += ((down ? 1 : 0) - press) * (1 - Math.exp(-dt / 0.05));

    pts[0].x = px; pts[0].y = py;
    const k = 1 - Math.exp(-dt / TAU);
    for (let i = 1; i < N; i++) {
      pts[i].x += (pts[i - 1].x - pts[i].x) * k;
      pts[i].y += (pts[i - 1].y - pts[i].y) * k;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (dirty) ctx.clearRect(dirty[0], dirty[1], dirty[2], dirty[3]);
    dirty = null;
    if (vis > 0.01) {
      let x0 = px, y0 = py, x1 = px, y1 = py;
      for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      const m = HEAD + 4;
      dirty = [x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m];
      ctx.globalAlpha = vis;
      ctx.fillStyle = color;
      drawTail();
      ctx.beginPath();
      ctx.arc(px, py, HEAD * (1 - press * 0.35), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
