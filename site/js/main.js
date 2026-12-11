// ElZer0 showcase page. No libraries: View Transitions, Web Animations API, canvas and
// CSS scroll-driven animations. Every interactive section is a small, honest model of
// what the Java server actually does.

import { BENCH } from './bench-data.js';
import { COMMANDS as REFERENCE, GROUP_FILES } from './commands.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const enc = new TextEncoder();
const byteLen = (s) => enc.encode(s).length;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, reduced ? 0 : ms));
const span = (cls, text = '') => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
const fmtCompact = (v) => v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'k' : String(v);

/* =====================================================================
   1. Headlines arrive as RESP bulk strings: "$6\r\nElZer0\r\n". The bytes
      scramble into letters, then the length header and CRLF fold away.
   ===================================================================== */
const decoders = new Map();

function prepDecode(el) {
  const text = el.textContent.trim().replace(/\s+/g, ' ');
  const orig = el.innerHTML;
  el.setAttribute('aria-label', text);
  const head = span('resp-tok', `$${byteLen(text)}\\r\\n`);
  const tail = span('resp-tok resp-tok--crlf', '\\r\\n');
  head.setAttribute('aria-hidden', 'true');
  tail.setAttribute('aria-hidden', 'true');
  const chars = [];
  const frag = document.createDocumentFragment();
  frag.append(head);
  text.split(' ').forEach((word, wi) => {
    if (wi) frag.append(document.createTextNode(' '));
    const w = span('resp-word');
    w.style.cssText = 'display:inline-block;white-space:nowrap';
    w.setAttribute('aria-hidden', 'true');
    for (const ch of word) { const c = span('resp-ch is-pending', ch); c.dataset.ch = ch; w.append(c); chars.push(c); }
    frag.append(w);
  });
  frag.append(tail);
  el.replaceChildren(frag);

  let done = false;
  const timers = [];
  const finish = () => {
    if (done) return;
    done = true;
    timers.forEach(clearTimeout);
    el.innerHTML = orig;
    decoders.delete(el);
  };
  const play = () => {
    const glyphs = '$*:+-#0123456789ABCDEF';
    const per = Math.max(14, Math.min(38, 900 / chars.length));
    chars.forEach((c, i) => {
      const t0 = i * per;
      for (let k = 0; k < 3; k++) {
        timers.push(setTimeout(() => { c.classList.remove('is-pending'); c.textContent = glyphs[(Math.random() * glyphs.length) | 0]; }, t0 + k * 45));
      }
      timers.push(setTimeout(() => { c.textContent = c.dataset.ch; }, t0 + 135));
    });
    timers.push(setTimeout(() => {
      const anims = [head, tail].map((t) => t.animate(
        [{ width: t.offsetWidth + 'px', opacity: 1 }, { width: '0px', opacity: 0 }],
        { duration: 420, easing: 'cubic-bezier(.7,0,.2,1)', fill: 'forwards' }));
      Promise.all(anims.map((a) => a.finished)).then(finish, finish);
    }, chars.length * per + 260));
  };
  decoders.set(el, { play, finish });
}

if (!reduced) {
  $$('[data-resp-decode]').forEach(prepDecode);
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      decoders.get(e.target)?.play();
    });
  }, { threshold: 0.3 });
  decoders.forEach((_, el) => io.observe(el));
}

/* =====================================================================
   2. Spec counters: digits lock in left to right, like a register settling.
   ===================================================================== */
function runCounter(el) {
  const target = Number(el.dataset.count);
  const final = el.dataset.format === 'compact' ? fmtCompact(target) : target.toLocaleString('en-US');
  el.dataset.final = final;
  if (reduced) { el.textContent = final; return; }
  const t0 = performance.now();
  const dur = 1300;
  const step = (t) => {
    if (root.classList.contains('xray')) return;
    const p = Math.min(1, (t - t0) / dur);
    const locked = Math.floor(p * final.length);
    let s = '';
    for (let i = 0; i < final.length; i++) {
      const ch = final[i];
      s += i < locked || !/\d/.test(ch) ? ch : String((Math.random() * 10) | 0);
    }
    el.textContent = s;
    if (p < 1) requestAnimationFrame(step); else el.textContent = final;
  };
  requestAnimationFrame(step);
}
{
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { io.unobserve(e.target); runCounter(e.target); }
  }), { threshold: 0.6 });
  $$('[data-count]').forEach((el) => io.observe(el));
}

/* =====================================================================
   3. Server log ticker: one line typed at a time, then erased.
   ===================================================================== */
{
  const el = $('#ticker');
  // Line formats copied from the Java server's Log.info / Log.warn calls; numbers are examples.
  const lines = [
    '* Ready to accept connections tcp on 127.0.0.1:6379',
    '* DB loaded from append only file: 1204 commands, 311 keys in 0.004 seconds',
    '* Background append only file rewriting started (311 keys)',
    '* Background AOF rewrite finished successfully in 12 ms, new size 18342 bytes',
    '* Starting automatic rewriting of AOF on 100% growth',
    '# Client client#7@/172.18.0.4:51234 scheduled to be closed for overcoming of output buffer limits (hard limit, 33554432 bytes)',
    '# Closing client that reached max query buffer length: client#9@/127.0.0.1:50412 (qbuf=1073741840)',
    '# !!! Warning: short read while loading the AOF file appendonly.aof !!!',
    '# AOF loaded anyway: dropping the last 15 bytes (incomplete command at offset 18327)',
    '* Shutting down',
  ];
  const stamp = () => {
    const d = new Date();
    const m = d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const t = d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
    return `4120:M ${m} ${t} `;
  };
  let li = 0;
  const loop = async () => {
    for (;;) {
      const text = stamp() + lines[li++ % lines.length];
      if (reduced) { el.textContent = text; await new Promise((r) => setTimeout(r, 3000)); continue; }
      for (let i = 1; i <= text.length; i++) { el.textContent = text.slice(0, i) + '▌'; await sleep(16); }
      el.textContent = text;
      await sleep(2200);
      for (let i = text.length; i >= 0; i -= 4) { el.textContent = text.slice(0, i); await sleep(8); }
    }
  };
  loop();
}

/* =====================================================================
   4. Event-loop dial: the phases tick over; faster while you scroll
      (more readiness events, more loop iterations).
   ===================================================================== */
{
  const phases = $$('.dial__phases li');
  let phase = 0, acc = 0, prev = performance.now(), lastScroll = -1e9;
  addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
  const tick = (t) => {
    acc += t - prev; prev = t;
    const step = t - lastScroll < 200 ? 70 : 480;
    if (acc >= step) {
      acc = 0; phase = (phase + 1) % phases.length;
      phases.forEach((p, i) => p.classList.toggle('on', i === phase));
    }
    requestAnimationFrame(tick);
  };
  if (!reduced) requestAnimationFrame(tick); else phases[0]?.classList.add('on');
}

/* =====================================================================
   5. X-RAY: the page as RESP. A View Transition reveals it through
      interlaced scanlines.
   ===================================================================== */
{
  const btn = $('#xray');
  const SEL = '.hero__title, .sec__title, .run__title, .sec__kicker, .hero__lede, .eyebrow, .part h3, .part > p:not(.part__pkg):not(.part__file), .trade h3, .note';
  const setXray = (on) => {
    [...decoders.values()].forEach((d) => d.finish());
    $$(SEL).forEach((el) => {
      if (on) {
        el.dataset.xrHtml = el.innerHTML;
        const t = el.textContent.trim().replace(/\s+/g, ' ');
        el.innerHTML = `<span class="xr-len">$${byteLen(t)}</span><span class="xr-ctl">\\r\\n</span>${esc(t)}<span class="xr-ctl">\\r\\n</span>`;
        el.classList.add('xr');
      } else if (el.dataset.xrHtml !== undefined) {
        el.innerHTML = el.dataset.xrHtml;
        delete el.dataset.xrHtml;
        el.classList.remove('xr');
      }
    });
    $$('.spec dd > span[data-count]').forEach((el) => {
      if (on) el.innerHTML = `<span class="xr-ctl">:</span>${el.dataset.count}<span class="xr-ctl">\\r\\n</span>`;
      else el.textContent = el.dataset.final ?? '0';
    });
    root.classList.toggle('xray', on);
    btn.setAttribute('aria-pressed', String(on));
  };
  const toggle = () => {
    const on = !root.classList.contains('xray');
    if (document.startViewTransition && !reduced) document.startViewTransition(() => setXray(on));
    else setXray(on);
  };
  btn.addEventListener('click', toggle);
  addEventListener('keydown', (e) => {
    if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey &&
        !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) toggle();
  });
}

/* =====================================================================
   6. Console: a JavaScript port of ElZer0's command layer (same error
      strings, same reply shapes), with RESP shown on the wire.
   ===================================================================== */
class RespError extends Error {}
const R = {
  ok: { type: 'simple', v: 'OK' },
  nil: { type: 'bulk', v: null },
  simple: (v) => ({ type: 'simple', v }),
  err: (v) => ({ type: 'error', v }),
  int: (v) => ({ type: 'int', v: String(v) }),
  bulk: (v) => ({ type: 'bulk', v }),
  arr: (v) => ({ type: 'array', v }),
};
const WRONGTYPE = 'WRONGTYPE Operation against a key holding the wrong kind of value';
const NOTINT = 'ERR value is not an integer or out of range';
const SYNTAX = 'ERR syntax error';
const MAX = 9223372036854775807n, MIN = -9223372036854775808n;
const INT_RE = /^-?(0|[1-9]\d{0,18})$/;
const parseLong = (s) => {
  if (!INT_RE.test(s)) throw new RespError(NOTINT);
  const b = BigInt(s);
  if (b > MAX || b < MIN) throw new RespError(NOTINT);
  return b;
};

class MiniStore {
  constructor() { this.data = new Map(); this.exp = new Map(); this.expired = 0; }
  get(k) { // lazy expiry, exactly where the server does it: on lookup
    const e = this.exp.get(k);
    if (e !== undefined && e <= Date.now()) { this.data.delete(k); this.exp.delete(k); this.expired++; }
    return this.data.get(k);
  }
  // Active expiry, as in Database.activeExpireCycle: sample 20 keys that have a TTL, delete the
  // expired ones, and go again while more than 25% of the sample was expired.
  activeExpireCycle() {
    const now = Date.now();
    for (let round = 0; round < 16; round++) {
      const keys = [...this.exp.keys()];
      if (!keys.length) return;
      const n = Math.min(20, keys.length);
      let dead = 0;
      for (let i = 0; i < n; i++) {
        const k = keys[(Math.random() * keys.length) | 0];
        const e = this.exp.get(k);
        if (e !== undefined && e <= now) { this.data.delete(k); this.exp.delete(k); this.expired++; dead++; }
      }
      if (dead <= n / 4) return;
    }
  }
  typed(k, t) { const v = this.get(k); if (v && v.t !== t) throw new RespError(WRONGTYPE); return v; }
  getOrCreate(k, t, make) { let v = this.typed(k, t); if (!v) { v = { t, v: make() }; this.data.set(k, v); } return v; }
  del(k) { const had = this.get(k) !== undefined; this.data.delete(k); this.exp.delete(k); return had; }
  setString(k, s) { this.data.set(k, { t: 'string', v: s }); this.exp.delete(k); }
  put(k, s) { this.data.set(k, { t: 'string', v: s }); } // keeps the TTL (INCR, SET KEEPTTL)
  dropIfEmpty(k, v) { if ((v.t === 'list' ? v.v.length : v.v.size) === 0) this.del(k); }
}

const globToRe = (p) => new RegExp('^' + p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
const bulks = (xs) => R.arr(xs.map(R.bulk));
const incrBy = (db, k, by) => {
  const v = db.typed(k, 'string');
  let cur = 0n;
  if (v) cur = parseLong(v.v);
  const n = cur + by;
  if (n > MAX || n < MIN) throw new RespError('ERR increment or decrement would overflow');
  if (v) v.v = String(n); else db.put(k, String(n));
  return R.int(n);
};
const pop = (db, a, left) => {
  if (a.length > 3) throw new RespError(`ERR wrong number of arguments for '${left ? 'lpop' : 'rpop'}' command`);
  const l = db.typed(a[1], 'list');
  if (a.length === 3) {
    const n = parseLong(a[2]);
    if (n < 0n) throw new RespError('ERR value is out of range, must be positive');
    if (!l) return R.arr(null);
    const out = [];
    for (let i = 0n; i < n && l.v.length; i++) out.push(left ? l.v.shift() : l.v.pop());
    db.dropIfEmpty(a[1], l);
    return bulks(out);
  }
  if (!l) return R.nil;
  const x = left ? l.v.shift() : l.v.pop();
  db.dropIfEmpty(a[1], l);
  return R.bulk(x);
};
const expireCmd = (unit, name) => (db, a) => {
  let nx = false, xx = false, gt = false, lt = false;
  for (const o of a.slice(3)) {
    const u = o.toUpperCase();
    if (u === 'NX') nx = true; else if (u === 'XX') xx = true; else if (u === 'GT') gt = true; else if (u === 'LT') lt = true;
    else throw new RespError('ERR Unsupported option ' + o);
  }
  if (nx && (xx || gt || lt)) throw new RespError('ERR NX and XX, GT or LT options at the same time are not compatible');
  if (gt && lt) throw new RespError('ERR GT and LT options at the same time are not compatible');
  const v = parseLong(a[2]), now = BigInt(Date.now());
  const when = unit === 'EX' ? now + v * 1000n : unit === 'PX' ? now + v : unit === 'EXAT' ? v * 1000n : v;
  if (when > MAX || when < MIN) throw new RespError(`ERR invalid expire time in '${name}' command`);
  if (!db.get(a[1])) return R.int(0);
  const cur = db.exp.has(a[1]) ? BigInt(db.exp.get(a[1])) : -1n; // -1: no TTL, "infinite" for GT/LT
  const skip = (nx && cur >= 0n) || (xx && cur < 0n) || (gt && (cur < 0n || when <= cur)) || (lt && cur >= 0n && when >= cur);
  if (skip) return R.int(0);
  db.exp.set(a[1], Number(when)); // a deadline in the past: expired now, reclaimed lazily or actively
  return R.int(1);
};
const toAbsoluteMs = (unit, v, name) => { // StringCommands.toAbsoluteMillis
  if (v <= 0n) throw new RespError(`ERR invalid expire time in '${name}' command`);
  const now = BigInt(Date.now());
  const ms = unit === 'EX' ? now + v * 1000n : unit === 'PX' ? now + v : unit === 'EXAT' ? v * 1000n : v;
  if (ms > MAX) throw new RespError(`ERR invalid expire time in '${name}' command`);
  return Number(ms);
};
const bpop = (left) => (db, a, srv) => {
  const t = a[a.length - 1];
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) || !Number.isFinite(Number(t))) throw new RespError('ERR timeout is not a float or out of range');
  if (Number(t) < 0) throw new RespError('ERR timeout is negative');
  for (const k of a.slice(1, -1)) {
    const l = db.typed(k, 'list');
    if (l && l.v.length) { const x = left ? l.v.shift() : l.v.pop(); db.dropIfEmpty(k, l); return bulks([k, x]); }
  }
  if (srv.executing) return R.arr(null); // inside EXEC a blocking pop never blocks
  throw new RespError('ERR [browser simulation] the Java server would park this client here until a push or the timeout; this console can\'t. See 04 / BLPOP.');
};
const ttl = (db, k, div) => {
  if (!db.get(k)) return R.int(-2);
  const e = db.exp.get(k);
  if (e === undefined) return R.int(-1);
  const left = Math.max(0, e - Date.now());
  return R.int(div === 1 ? left : Math.floor((left + 500) / 1000)); // KeyCommands.ttl rounding
};

// name: [arity, fn]. Positive arity is exact, negative is a minimum, as in Redis.
const COMMANDS = {
  ping: [-1, (db, a) => { if (a.length > 2) throw new RespError("ERR wrong number of arguments for 'ping' command"); return a.length === 2 ? R.bulk(a[1]) : R.simple('PONG'); }],
  echo: [2, (db, a) => R.bulk(a[1])],
  command: [-1, () => R.arr([])],
  auth: [-2, (db, a) => { // this demo has no password, like a fresh server on loopback
    if (a.length > 3) throw new RespError(SYNTAX);
    if (a.length === 2) throw new RespError('ERR AUTH <password> called without any password configured for the default user. Are you sure your configuration is correct?');
    if (a[1] !== 'default') throw new RespError('WRONGPASS invalid username-password pair or user is disabled.');
    return R.ok;
  }],
  set: [-3, (db, a) => { // SET key value [NX|XX] [GET] [EX|PX|EXAT|PXAT n | KEEPTTL]
    let nx = false, xx = false, get = false, keepTtl = false, at = -1, opt = null;
    for (let i = 3; i < a.length; i++) {
      const o = a[i].toUpperCase();
      if (o === 'NX' && !xx) nx = true;
      else if (o === 'XX' && !nx) xx = true;
      else if (o === 'GET') get = true;
      else if (o === 'KEEPTTL' && opt === null) keepTtl = true;
      else if (['EX', 'PX', 'EXAT', 'PXAT'].includes(o) && opt === null && !keepTtl && i + 1 < a.length) { opt = o; at = toAbsoluteMs(o, parseLong(a[++i]), 'set'); }
      else throw new RespError(SYNTAX);
    }
    let old = null;
    if (get) { const v = db.typed(a[1], 'string'); old = v ? v.v : null; }
    const exists = get ? old !== null : db.get(a[1]) !== undefined;
    if ((nx && exists) || (xx && !exists)) return get ? R.bulk(old) : R.nil;
    if (keepTtl) db.put(a[1], a[2]); else db.setString(a[1], a[2]);
    if (at >= 0) db.exp.set(a[1], at);
    return get ? R.bulk(old) : R.ok;
  }],
  get: [2, (db, a) => { const v = db.typed(a[1], 'string'); return R.bulk(v ? v.v : null); }],
  strlen: [2, (db, a) => { const v = db.typed(a[1], 'string'); return R.int(v ? byteLen(v.v) : 0); }],
  del: [-2, (db, a) => R.int(a.slice(1).filter((k) => db.del(k)).length)],
  exists: [-2, (db, a) => R.int(a.slice(1).filter((k) => db.get(k) !== undefined).length)],
  incr: [2, (db, a) => incrBy(db, a[1], 1n)],
  decr: [2, (db, a) => incrBy(db, a[1], -1n)],
  incrby: [3, (db, a) => incrBy(db, a[1], parseLong(a[2]))],
  decrby: [3, (db, a) => { const by = parseLong(a[2]); if (by === MIN) throw new RespError('ERR decrement would overflow'); return incrBy(db, a[1], -by); }],
  mget: [-2, (db, a) => R.arr(a.slice(1).map((k) => { const v = db.get(k); return R.bulk(v && v.t === 'string' ? v.v : null); }))],
  mset: [-3, (db, a) => {
    if (a.length % 2 === 0) throw new RespError("ERR wrong number of arguments for 'mset' command");
    for (let i = 1; i < a.length; i += 2) db.setString(a[i], a[i + 1]);
    return R.ok;
  }],
  keys: [2, (db, a) => { const re = globToRe(a[1]); return bulks([...db.data.keys()].filter((k) => db.get(k) && re.test(k))); }],
  dbsize: [1, (db) => R.int(db.data.size)], // like Database.size(): expired-but-unreclaimed keys count
  flushall: [-1, (db, a) => {
    if (a.length > 2 || (a.length === 2 && !['SYNC', 'ASYNC'].includes(a[1].toUpperCase()))) throw new RespError(SYNTAX);
    db.data.clear(); db.exp.clear(); return R.ok;
  }],
  type: [2, (db, a) => { const v = db.get(a[1]); return R.simple(v ? v.t : 'none'); }],
  expire: [-3, expireCmd('EX', 'expire')],
  pexpire: [-3, expireCmd('PX', 'pexpire')],
  expireat: [-3, expireCmd('EXAT', 'expireat')],
  pexpireat: [-3, expireCmd('PXAT', 'pexpireat')],
  ttl: [2, (db, a) => ttl(db, a[1], 1000)],
  pttl: [2, (db, a) => ttl(db, a[1], 1)],
  persist: [2, (db, a) => R.int(db.get(a[1]) && db.exp.delete(a[1]) ? 1 : 0)],
  lpush: [-3, (db, a) => { const l = db.getOrCreate(a[1], 'list', () => []); a.slice(2).forEach((x) => l.v.unshift(x)); return R.int(l.v.length); }],
  rpush: [-3, (db, a) => { const l = db.getOrCreate(a[1], 'list', () => []); l.v.push(...a.slice(2)); return R.int(l.v.length); }],
  lpop: [-2, (db, a) => pop(db, a, true)],
  rpop: [-2, (db, a) => pop(db, a, false)],
  llen: [2, (db, a) => { const l = db.typed(a[1], 'list'); return R.int(l ? l.v.length : 0); }],
  lrange: [4, (db, a) => {
    let s = Number(parseLong(a[2])), e = Number(parseLong(a[3])); // parsed first, as in ListCommands
    const l = db.typed(a[1], 'list');
    if (!l) return R.arr([]);
    const n = l.v.length;
    if (s < 0) s += n; if (e < 0) e += n; if (s < 0) s = 0;
    if (s > e || s >= n) return R.arr([]);
    return bulks(l.v.slice(s, Math.min(e, n - 1) + 1));
  }],
  blpop: [-3, bpop(true)],
  brpop: [-3, bpop(false)],
  select: [2, (db, a) => { if (parseLong(a[1]) !== 0n) throw new RespError('ERR DB index is out of range'); return R.ok; }],
  publish: [3, () => R.int(0)], // no other connections exist in the browser, so nobody receives it
  hset: [-4, (db, a) => {
    if (a.length % 2 === 1) throw new RespError("ERR wrong number of arguments for 'hset' command");
    const h = db.getOrCreate(a[1], 'hash', () => new Map());
    let added = 0;
    for (let i = 2; i < a.length; i += 2) { if (!h.v.has(a[i])) added++; h.v.set(a[i], a[i + 1]); }
    return R.int(added);
  }],
  hget: [3, (db, a) => { const h = db.typed(a[1], 'hash'); return R.bulk(h?.v.get(a[2]) ?? null); }],
  hgetall: [2, (db, a) => { const h = db.typed(a[1], 'hash'); return bulks(h ? [...h.v].flat() : []); }],
  hdel: [-3, (db, a) => { const h = db.typed(a[1], 'hash'); if (!h) return R.int(0); const n = a.slice(2).filter((f) => h.v.delete(f)).length; db.dropIfEmpty(a[1], h); return R.int(n); }],
  hexists: [3, (db, a) => R.int(db.typed(a[1], 'hash')?.v.has(a[2]) ? 1 : 0)],
  hlen: [2, (db, a) => R.int(db.typed(a[1], 'hash')?.v.size ?? 0)],
  sadd: [-3, (db, a) => { const s = db.getOrCreate(a[1], 'set', () => new Set()); let n = 0; a.slice(2).forEach((m) => { if (!s.v.has(m)) { s.v.add(m); n++; } }); return R.int(n); }],
  srem: [-3, (db, a) => { const s = db.typed(a[1], 'set'); if (!s) return R.int(0); const n = a.slice(2).filter((m) => s.v.delete(m)).length; db.dropIfEmpty(a[1], s); return R.int(n); }],
  smembers: [2, (db, a) => bulks([...(db.typed(a[1], 'set')?.v ?? [])])],
  sismember: [3, (db, a) => R.int(db.typed(a[1], 'set')?.v.has(a[2]) ? 1 : 0)],
  scard: [2, (db, a) => R.int(db.typed(a[1], 'set')?.v.size ?? 0)],
  multi: [1, null], exec: [1, null], discard: [1, null],
};

class MiniServer {
  constructor() { this.db = new MiniStore(); this.inMulti = false; this.queue = []; this.dirty = false; this.commands = 0; this.executing = false; }
  run(a) {
    this.commands++;
    try { return COMMANDS[a[0].toLowerCase()][1](this.db, a, this); }
    catch (e) { if (e instanceof RespError) return R.err(e.message); throw e; }
  }
  dispatch(a) {
    const name = a[0].toLowerCase();
    const c = COMMANDS[name];
    if (!c) {
      if (this.inMulti) this.dirty = true;
      return R.err(`ERR unknown command '${a[0]}', with args beginning with: ${a.slice(1).map((x) => `'${x}' `).join('')}`);
    }
    const [arity] = c;
    if ((arity > 0 && a.length !== arity) || a.length < -arity) {
      if (this.inMulti) this.dirty = true;
      return R.err(`ERR wrong number of arguments for '${name}' command`);
    }
    if (name === 'multi' || name === 'exec' || name === 'discard') this.commands++;
    if (name === 'multi') {
      if (this.inMulti) return R.err('ERR MULTI calls can not be nested');
      this.inMulti = true; this.queue = []; this.dirty = false;
      return R.ok;
    }
    if (name === 'exec') {
      if (!this.inMulti) return R.err('ERR EXEC without MULTI');
      const q = this.queue, dirty = this.dirty;
      this.inMulti = false; this.queue = [];
      if (dirty) return R.err('EXECABORT Transaction discarded because of previous errors.');
      this.executing = true;
      try { return R.arr(q.map((x) => this.run(x))); } finally { this.executing = false; }
    }
    if (name === 'discard') {
      if (!this.inMulti) return R.err('ERR DISCARD without MULTI');
      this.inMulti = false; this.queue = [];
      return R.ok;
    }
    if (this.inMulti) { this.queue.push(a); return R.simple('QUEUED'); }
    return this.run(a);
  }
}

const encodeCommand = (a) => `*${a.length}\r\n` + a.map((x) => `$${byteLen(x)}\r\n${x}\r\n`).join('');
const encodeReply = (r) => {
  switch (r.type) {
    case 'simple': return `+${r.v}\r\n`;
    case 'error': return `-${r.v}\r\n`;
    case 'int': return `:${r.v}\r\n`;
    case 'bulk': return r.v === null ? '$-1\r\n' : `$${byteLen(r.v)}\r\n${r.v}\r\n`;
    case 'array': return r.v === null ? '*-1\r\n' : `*${r.v.length}\r\n` + r.v.map(encodeReply).join('');
  }
};
const quote = (s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"';
const formatReply = (r) => { // redis-cli's human-readable rendering
  switch (r.type) {
    case 'simple': return r.v;
    case 'error': return '(error) ' + r.v;
    case 'int': return '(integer) ' + r.v;
    case 'bulk': return r.v === null ? '(nil)' : quote(r.v);
    case 'array': {
      if (r.v === null) return '(nil)';
      if (!r.v.length) return '(empty array)';
      const w = String(r.v.length).length;
      return r.v.map((x, i) => {
        const prefix = `${String(i + 1).padStart(w)}) `;
        return prefix + formatReply(x).split('\n').join('\n' + ' '.repeat(prefix.length));
      }).join('\n');
    }
  }
};
// sdssplitargs-style tokenizer: quotes and escapes, like redis-cli
const tokenize = (s) => {
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    let cur = '';
    if (s[i] === '"' || s[i] === "'") {
      const q = s[i++];
      while (i < s.length && s[i] !== q) {
        if (q === '"' && s[i] === '\\' && i + 1 < s.length) {
          const n = s[++i];
          cur += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t' : n;
          i++;
        } else cur += s[i++];
      }
      if (i >= s.length) return null;
      i++;
    } else while (i < s.length && !/\s/.test(s[i])) cur += s[i++];
    out.push(cur);
  }
  return out;
};
const splitPipeline = (line) => {
  const parts = [];
  let cur = '', q = null;
  for (const ch of line) {
    if (q) { cur += ch; if (ch === q) q = null; }
    else if (ch === '"' || ch === "'") { q = ch; cur += ch; }
    else if (ch === ';') { parts.push(cur); cur = ''; }
    else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
};
const packetHtml = (bytes) => {
  const cut = bytes.length > 420 ? bytes.slice(0, 420) : bytes;
  return cut.split('\r\n').map(esc).join('<span class="crlf">\\r\\n</span>') + (cut !== bytes ? '<span class="crlf"> …</span>' : '');
};

{
  const server = new MiniServer();
  const out = $('#termOut');
  const form = $('#termForm');
  const input = $('#termInput');
  const reqTrack = $('#reqTrack'), repTrack = $('#repTrack');
  const [reqLabel, repLabel] = $$('.wire__label');
  const stage = $('#wireStage');
  const arc = $('#loopArc');
  const history = [];
  let hIdx = 0;
  let chain = Promise.resolve();

  const line = (cls, text) => {
    const d = document.createElement('div');
    d.className = cls; d.textContent = text;
    out.append(d);
    while (out.children.length > 240) out.firstChild.remove();
    out.scrollTop = out.scrollHeight;
  };
  const stream = (track, bytes, cls) => {
    track.replaceChildren();
    const p = document.createElement('div');
    p.className = 'packet ' + cls;
    p.innerHTML = packetHtml(bytes);
    track.append(p);
    if (!reduced) p.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
      { duration: Math.min(800, 180 + bytes.length * 5), easing: 'steps(14, end)' });
  };
  const spin = () => { arc.classList.remove('is-spinning'); void arc.getBoundingClientRect(); arc.classList.add('is-spinning'); };

  line('l-sys', '# browser simulation: a JavaScript port of ElZer0\'s command layer.');
  line('l-sys', '# same replies and errors as the Java server, but no Java, no socket, no AOF.');
  line('l-sys', '# try a chip below, or type HELP');

  const submit = (raw) => {
    const text = raw.trim();
    if (!text) return;
    history.push(text); hIdx = history.length;
    chain = chain.then(async () => {
      const lower = text.toLowerCase();
      if (lower === 'help') {
        line('l-cmd', text);
        line('l-sys', '# ' + Object.keys(COMMANDS).map((c) => c.toUpperCase()).join(' '));
        line('l-sys', '# CLEAR empties this screen. Separate commands with ; to pipeline them.');
        return;
      }
      if (lower === 'clear') { out.replaceChildren(); return; }
      const cmds = splitPipeline(text).map(tokenize);
      cmds.forEach((c, i) => line('l-cmd', splitPipeline(text)[i]));
      if (cmds.some((c) => c === null)) { line('l-err', 'Invalid argument(s)'); return; }
      const valid = cmds.filter((c) => c.length);
      const reqBytes = valid.map(encodeCommand).join('');
      reqLabel.textContent = `REQUEST · ${byteLen(reqBytes)} bytes · ${valid.length} command${valid.length > 1 ? 's' : ''} in one write`;
      stream(reqTrack, reqBytes, 'packet--req');
      stage.textContent = 'OP_READ ready · read() → parser';
      await sleep(Math.min(800, 180 + reqBytes.length * 5));
      spin();
      stage.textContent = `parse → lookup → execute ×${valid.length}`;
      await sleep(420);
      const replies = valid.map((c) => server.dispatch(c));
      const repBytes = replies.map(encodeReply).join('');
      repLabel.textContent = `REPLY · ${byteLen(repBytes)} bytes · flushed in one write()`;
      stage.textContent = 'beforeSleep → write() → select()';
      stream(repTrack, repBytes, 'packet--rep');
      await sleep(Math.min(700, 160 + repBytes.length * 5));
      replies.forEach((r) => line(r.type === 'error' ? 'l-rep l-err' : 'l-rep', formatReply(r)));
      stage.textContent = 'idle · select() sleeping';
      renderInspector();
    });
  };

  form.addEventListener('submit', (e) => { e.preventDefault(); submit(input.value); input.value = ''; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && hIdx > 0) { input.value = history[--hIdx]; e.preventDefault(); }
    if (e.key === 'ArrowDown') { hIdx = Math.min(history.length, hIdx + 1); input.value = history[hIdx] ?? ''; e.preventDefault(); }
  });
  let typing = false;
  const typeAndSubmit = async (text) => {
    if (typing) return;
    typing = true;
    input.value = '';
    for (const ch of text) { input.value += ch; await sleep(14); }
    submit(input.value);
    input.value = '';
    typing = false;
  };
  $$('#chips .chip').forEach((chip) => chip.addEventListener('click', () => typeAndSubmit(chip.textContent)));

  // The command reference's "Run" buttons send their example here.
  addEventListener('elzer0:run', async (e) => {
    $('#console').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    await sleep(500);
    input.focus({ preventScroll: true });
    typeAndSubmit(e.detail);
  });

  // ---- keyspace inspector: reads the simulation's own MiniStore (no separate mock data)
  const ins = { body: $('#insBody'), empty: $('#insEmpty'), keys: $('#insKeys'), ttl: $('#insTtl'), cmds: $('#insCmds'), expired: $('#insExpired') };
  const cut = (t, n = 60) => (t.length > n ? t.slice(0, n) + '…' : t);
  const preview = (v) => {
    switch (v.t) {
      case 'string': return quote(v.v);
      case 'list': return `[${v.v.map(quote).join(', ')}]`;
      case 'hash': return `{${[...v.v].map(([f, x]) => `${quote(f)}: ${quote(x)}`).join(', ')}}`;
      default: return `{${[...v.v].map(quote).join(', ')}}`;
    }
  };
  const size = (v) => v.t === 'string' ? `${byteLen(v.v)} B` : `${v.t === 'list' ? v.v.length : v.v.size} item${(v.t === 'list' ? v.v.length : v.v.size) === 1 ? '' : 's'}`;
  const ttlText = (ms) => ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s` : ms >= 10000 ? `${Math.floor(ms / 1000)}s` : `${(ms / 1000).toFixed(1)}s`;
  let inspectorVisible = true;
  const renderInspector = () => {
    const db = server.db, now = Date.now();
    ins.keys.textContent = db.data.size;
    ins.ttl.textContent = db.exp.size;
    ins.cmds.textContent = server.commands;
    ins.expired.textContent = db.expired;
    const rows = [...db.data].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, 200);
    ins.body.innerHTML = rows.map(([k, v]) => {
      const e = db.exp.get(k);
      let ttl = '<span class="ins-none">none</span>', cls = '';
      if (e !== undefined) {
        const left = e - now;
        if (left <= 0) { ttl = 'expired · not yet reclaimed'; cls = ' class="ins-dead"'; }
        else ttl = ttlText(left);
      }
      return `<tr${cls}><th scope="row">${esc(cut(k, 32))}</th><td><span class="ins-type ins-type--${v.t}">${v.t}</span></td>` +
        `<td><span class="ins-val">${esc(cut(preview(v)))}</span> <span class="ins-size">${size(v)}</span></td><td>${ttl}</td></tr>`;
    }).join('');
    ins.empty.hidden = rows.length > 0;
  };
  new IntersectionObserver((en) => { inspectorVisible = en[0].isIntersecting; }).observe($('#inspector'));
  // hz 10, like the server cron: active expiry, then refresh the TTL column while it's on screen.
  let tick = 0;
  setInterval(() => { server.db.activeExpireCycle(); if (inspectorVisible && ++tick % 3 === 0) renderInspector(); }, 100);
  renderInspector();
}

/* =====================================================================
   7. Byte stream: the same resumable parser as RespParser.java, fed one
      TCP segment at a time.
   ===================================================================== */
class StepParser {
  constructor() { this.buf = ''; this.ri = 0; this.remaining = 0; this.bulkLen = -1; this.args = []; this.argNo = 0; }
  parse() {
    if (this.remaining === 0) {
      const e = this.buf.indexOf('\r\n', this.ri);
      if (e < 0) return null;
      this.remaining = parseInt(this.buf.slice(this.ri + 1, e), 10);
      this.ri = e + 2; this.args = []; this.argNo = 0;
    }
    while (this.remaining > 0) {
      if (this.bulkLen < 0) {
        const e = this.buf.indexOf('\r\n', this.ri);
        if (e < 0) return null;
        this.bulkLen = parseInt(this.buf.slice(this.ri + 1, e), 10);
        this.ri = e + 2;
      }
      if (this.buf.length - this.ri < this.bulkLen + 2) return null;
      this.args.push(this.buf.substr(this.ri, this.bulkLen));
      this.ri += this.bulkLen + 2; this.bulkLen = -1; this.remaining--; this.argNo++;
    }
    return this.args;
  }
  describe() {
    if (this.remaining === 0) return this.ri < this.buf.length ? "header '*N' line incomplete" : "waiting for '*'";
    if (this.bulkLen < 0) return `need '$len' line of arg ${this.argNo + 1}`;
    return `need ${this.bulkLen + 2 - (this.buf.length - this.ri)} more bytes of arg ${this.argNo + 1}`;
  }
}

{
  const cmds = [['SET', 'user:42', 'ada'], ['GET', 'user:42'], ['INCR', 'hits']];
  const bytes = cmds.map(encodeCommand).join('');
  const ends = new Set();
  { let p = 0; cmds.forEach((c) => { p += encodeCommand(c).length; ends.add(p - 1); }); }
  const box = $('#streamBytes');
  const cells = [...bytes].map((ch, i) => {
    const s = span('byte' + (ch === '\r' || ch === '\n' ? ' ctl' : '') + (ends.has(i) ? ' gap' : ''),
      ch === '\r' ? '\\r' : ch === '\n' ? '\\n' : ch);
    box.append(s);
    return s;
  });
  const size = $('#segSize'), sizeOut = $('#segSizeOut'), run = $('#segRun'), rnd = $('#segRandom');
  const st = { state: $('#pState'), missing: $('#pMissing'), bulk: $('#pBulk'), done: $('#pDone') };
  const parsedList = $('#streamParsed');
  size.addEventListener('input', () => { sizeOut.textContent = size.value; });
  let token = 0;

  const play = async (segments) => {
    const my = ++token;
    run.disabled = rnd.disabled = true;
    cells.forEach((c) => (c.className = c.className.replace(/\b(arrived|seg-a|seg-b|consumed|cursor)\b/g, '').trim()));
    parsedList.replaceChildren();
    const p = new StepParser();
    let pos = 0, done = 0;
    for (let si = 0; si < segments.length; si++) {
      if (my !== token) return;
      const end = Math.min(bytes.length, pos + segments[si]);
      for (let i = pos; i < end; i++) cells[i].classList.add('arrived', si % 2 ? 'seg-b' : 'seg-a');
      p.buf = bytes.slice(0, end);
      pos = end;
      let r;
      while ((r = p.parse())) {
        done++;
        const li = document.createElement('li');
        li.textContent = r.join(' ');
        parsedList.append(li);
      }
      cells.forEach((c, i) => { c.classList.toggle('consumed', i < p.ri); c.classList.toggle('cursor', i === p.ri && i < end); });
      st.state.textContent = `read() #${si + 1}: +${segments[si]} B → ${p.describe()}`;
      st.missing.textContent = String(p.remaining);
      st.bulk.textContent = String(p.bulkLen);
      st.done.textContent = `${done} / ${cmds.length}`;
      await sleep(segments.length > 30 ? 120 : 420);
    }
    run.disabled = rnd.disabled = false;
  };
  const fixed = () => { const n = +size.value, segs = []; for (let i = 0; i < bytes.length; i += n) segs.push(n); return segs; };
  run.addEventListener('click', () => play(fixed()));
  rnd.addEventListener('click', () => {
    const segs = []; let left = bytes.length;
    while (left > 0) { const n = Math.min(left, 1 + ((Math.random() * 24) | 0)); segs.push(n); left -= n; }
    play(segs);
  });
  const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { io.disconnect(); play(fixed()); } }, { threshold: 0.4 });
  io.observe(box);
}

/* =====================================================================
   8. Expiry lab: 600 keys. Lazy expiry on "read" (hover), active expiry
      sampling 20 random volatile keys, repeating while >25% were dead.
      The volatile set is a dense array + position index, like
      ExpireTable.java, so a random pick is O(1).
   ===================================================================== */
{
  const cv = $('#expiryCanvas');
  const ctx = cv.getContext('2d');
  const COLS = 30, ROWS = 20, N = COLS * ROWS;
  const live = new Uint8Array(N), ttl = new Float64Array(N), deadline = new Float64Array(N);
  const sampledAt = new Float64Array(N).fill(-1e9), diedAt = new Float64Array(N).fill(-1e9), lazyAt = new Float64Array(N).fill(-1e9);
  const vol = [], pos = new Int32Array(N).fill(-1);
  const addVol = (i) => { pos[i] = vol.length; vol.push(i); };
  const remVol = (i) => { const p = pos[i]; if (p < 0) return; const last = vol.pop(); if (last !== i) { vol[p] = last; pos[last] = p; } pos[i] = -1; };
  let share = 0.7, active = true, recA = 0, recL = 0, lastCycle = '—', hover = -1, visible = false;

  const setKey = (i, now) => {
    live[i] = 1;
    if (Math.random() < share) { ttl[i] = 2500 + Math.random() * 16000; deadline[i] = now + ttl[i]; if (pos[i] < 0) addVol(i); }
    else remVol(i);
  };
  const delKey = (i, now) => { live[i] = 0; remVol(i); diedAt[i] = now; };
  const fill = () => {
    const now = performance.now();
    for (let i = 0; i < N; i++) { live[i] = 0; remVol(i); }
    for (let i = 0; i < N; i++) if (Math.random() < 0.88) setKey(i, now);
    recA = recL = 0; lastCycle = '—';
  };
  const cycle = (now) => {
    let iter = 0, sampled = 0, freed = 0, expired, n;
    do {
      iter++; expired = 0;
      n = Math.min(20, vol.length);
      for (let s = 0; s < n && vol.length; s++) {
        const i = vol[(Math.random() * vol.length) | 0];
        sampledAt[i] = now; sampled++;
        if (now >= deadline[i]) { delKey(i, now); expired++; freed++; recA++; }
      }
    } while (n > 0 && expired > n / 4 && iter < 16);
    lastCycle = `${iter} pass${iter > 1 ? 'es' : ''} · ${sampled} sampled · ${freed} freed`;
  };

  fill();
  setInterval(() => {
    const now = performance.now();
    if (active) cycle(now);
    for (let t = 0; t < 12; t++) { const i = (Math.random() * N) | 0; if (!live[i]) { setKey(i, now); break; } }
  }, 100);

  const meters = { live: $('#mLive'), stale: $('#mStale'), rec: $('#mReclaimed'), cyc: $('#mCycle') };
  setInterval(() => {
    if (!visible) return;
    const now = performance.now();
    let l = 0, s = 0;
    for (let i = 0; i < N; i++) if (live[i]) { if (pos[i] >= 0 && now >= deadline[i]) s++; else l++; }
    meters.live.textContent = l; meters.stale.textContent = s;
    meters.rec.textContent = `${recA} / ${recL}`;
    meters.cyc.textContent = active ? lastCycle : 'disabled: only reads reclaim';
  }, 200);

  const cellAt = (e) => {
    const r = cv.getBoundingClientRect();
    const c = Math.floor(((e.clientX - r.left) / r.width) * COLS), row = Math.floor(((e.clientY - r.top) / r.height) * ROWS);
    return c >= 0 && c < COLS && row >= 0 && row < ROWS ? row * COLS + c : -1;
  };
  cv.addEventListener('pointermove', (e) => {
    hover = cellAt(e);
    const now = performance.now();
    if (hover >= 0 && live[hover] && pos[hover] >= 0 && now >= deadline[hover]) { delKey(hover, now); lazyAt[hover] = now; recL++; }
  });
  cv.addEventListener('pointerleave', () => { hover = -1; });
  $('#ttlShare').addEventListener('input', (e) => { share = e.target.value / 100; $('#ttlShareOut').textContent = e.target.value; });
  $('#activeOn').addEventListener('change', (e) => { active = e.target.checked; });
  $('#expReset').addEventListener('click', fill);

  const draw = (now) => {
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d0d0d'; ctx.fillRect(0, 0, w, h);
    const cw = w / COLS, ch = h / ROWS, g = Math.max(1.5, cw * 0.08);
    for (let i = 0; i < N; i++) {
      const x = (i % COLS) * cw, y = ((i / COLS) | 0) * ch, iw = cw - 2 * g, ih = ch - 2 * g;
      if (!live[i]) { ctx.fillStyle = 'rgba(238,235,228,0.05)'; ctx.fillRect(x + g, y + g, iw, ih); }
      else if (pos[i] < 0) { ctx.fillStyle = 'rgba(238,235,228,0.82)'; ctx.fillRect(x + g, y + g, iw, ih); }
      else if (now >= deadline[i]) {
        ctx.fillStyle = `rgba(255,79,0,${0.72 + 0.28 * Math.sin(now / 160 + i)})`;
        ctx.fillRect(x + g, y + g, iw, ih);
      } else {
        const f = (deadline[i] - now) / ttl[i];
        ctx.strokeStyle = 'rgba(238,235,228,0.4)'; ctx.lineWidth = 1;
        ctx.strokeRect(x + g + 0.5, y + g + 0.5, iw - 1, ih - 1);
        ctx.fillStyle = 'rgba(238,235,228,0.6)';
        ctx.fillRect(x + g, y + g + ih * (1 - f), iw, ih * f);
      }
      const sa = now - sampledAt[i];
      if (sa < 260) { ctx.strokeStyle = `rgba(110,135,255,${1 - sa / 260})`; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, cw - 2, ch - 2); }
      const da = now - diedAt[i];
      if (da < 500) {
        const p = da / 500, grow = p * cw * 0.9, lazy = lazyAt[i] === diedAt[i];
        ctx.strokeStyle = lazy ? `rgba(238,235,228,${1 - p})` : `rgba(255,79,0,${1 - p})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + g - grow / 2, y + g - grow / 2, iw + grow, ih + grow);
      }
    }
    if (hover >= 0) {
      ctx.strokeStyle = '#eeebe4'; ctx.lineWidth = 2;
      ctx.strokeRect((hover % COLS) * cw + 1, ((hover / COLS) | 0) * ch + 1, cw - 2, ch - 2);
    }
  };
  const frame = (t) => { if (visible) draw(t); requestAnimationFrame(frame); };
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(cv);
  requestAnimationFrame(frame);
}

/* =====================================================================
   9. BLPOP: parked clients in a per-key FIFO; a push marks the key ready
      and, after the command finishes, waiters are served in order.
   ===================================================================== */
{
  const clientsBox = $('#bpClients'), listBox = $('#bpList'), log = $('#bpLog');
  const waiters = [], items = [];
  let nextClient = 1, nextJob = 1;
  const status = (extra = '') => {
    log.textContent = `${waiters.length} client${waiters.length === 1 ? '' : 's'} parked · ${items.length} in list · loop free${extra ? ' · ' + extra : ''}`;
  };
  const enter = (el, dx) => { if (!reduced) el.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.16,1,.3,1)' }); };

  const block = () => {
    const id = nextClient++;
    const el = document.createElement('div');
    el.className = 'client';
    el.innerHTML = `<span>client #${id} · BLPOP jobs 0</span><span class="client__state">parked ⏸</span>`;
    clientsBox.append(el);
    enter(el, -30);
    waiters.push({ id, el });
    serve();
  };
  const push = () => {
    const el = document.createElement('div');
    el.className = 'elem';
    el.textContent = `job-${nextJob++}`;
    listBox.append(el);
    enter(el, 40);
    items.push(el);
    status('RPUSH → key marked ready');
    setTimeout(serve, reduced ? 0 : 380); // handleReadyKeys runs after the command completes
  };
  const serve = () => {
    while (waiters.length && items.length) {
      const w = waiters.shift(), item = items.shift();
      const from = item.getBoundingClientRect(), to = w.el.getBoundingClientRect();
      const ghost = item.cloneNode(true);
      Object.assign(ghost.style, { position: 'fixed', left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', margin: 0, zIndex: 50, pointerEvents: 'none' });
      document.body.append(ghost);
      item.remove();
      const dx = to.right - from.width - 12 - from.left, dy = to.top + (to.height - from.height) / 2 - from.top;
      const a = ghost.animate([
        { transform: 'translate(0,0) rotate(0deg)' },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 60}px) rotate(-8deg)`, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(.6)`, opacity: 0.2 },
      ], { duration: reduced ? 1 : 650, easing: 'cubic-bezier(.7,0,.2,1)' });
      a.finished.then(() => {
        ghost.remove();
        w.el.classList.add('is-served');
        w.el.querySelector('.client__state').textContent = `← ${item.textContent}`;
        setTimeout(() => {
          const out = w.el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(-40px)' }], { duration: reduced ? 1 : 400, fill: 'forwards' });
          out.finished.then(() => w.el.remove());
        }, 1600);
      });
      status(`served client #${w.id} first-come, first-served`);
    }
    if (!items.length || !waiters.length) status();
  };
  $('#bpBlock').addEventListener('click', block);
  $('#bpPush').addEventListener('click', push);
  $('#bpPush3').addEventListener('click', () => { push(); setTimeout(push, 120); setTimeout(push, 240); });
  block(); block(); block();
}

/* =====================================================================
   10. AOF: appended before the reply, fsynced per policy, torn on
       power loss, truncated on replay, compacted by BGREWRITEAOF.
   ===================================================================== */
{
  const tape = $('#aofTape'), msg = $('#aofMsg');
  const bWrite = $('#aofWrite'), bCrash = $('#aofCrash'), bRecover = $('#aofRecover'), bRewrite = $('#aofRewrite');
  const stats = { size: $('#aofSize'), synced: $('#aofSynced'), data: $('#aofData') };
  let lines = []; // { args, bytes, synced, el, lost, torn }
  let policy = 'everysec', crashed = false, data = new Map(), busy = false, tornBytes = 0;
  const names = ['ada', 'linus', 'grace', 'ken', 'barbara'];
  let jobN = 1;

  const apply = (map, a) => {
    const [cmd, k, ...rest] = a;
    if (cmd === 'SET') map.set(k, rest[0]);
    else if (cmd === 'INCR') map.set(k, String(Number(map.get(k) ?? 0) + 1));
    else if (cmd === 'RPUSH') map.set(k, [...(Array.isArray(map.get(k)) ? map.get(k) : []), ...rest]);
    else if (cmd === 'DEL') map.delete(k);
  };
  const show = (bytes) => bytes.split('\r\n').join('\\r\\n');
  const render = () => {
    const live = lines.filter((l) => !l.lost);
    const size = live.reduce((s, l) => s + l.bytes, 0) + tornBytes;
    let synced = 0;
    for (const l of live) { if (!l.synced) break; synced += l.bytes; }
    stats.size.textContent = `${size} B`;
    stats.synced.textContent = `${synced} B`;
    stats.data.textContent = data.size ? [...data].map(([k, v]) => `${k}=${Array.isArray(v) ? '[' + v.join(',') + ']' : v}`).join(' ') : '{}';
  };
  const say = (text, cls = '') => { msg.textContent = text; msg.className = 'mono aof__msg ' + cls; };
  const append = (a, synced) => {
    const bytes = encodeCommand(a);
    const el = document.createElement('div');
    el.className = 'ln fresh' + (synced ? '' : ' unsynced');
    el.textContent = show(bytes);
    tape.append(el);
    tape.scrollTop = tape.scrollHeight;
    const l = { args: a, bytes: byteLen(bytes), synced, el };
    lines.push(l);
    return l;
  };
  const fsyncAll = () => { lines.forEach((l) => { if (!l.lost && !l.synced) { l.synced = true; l.el.classList.remove('unsynced'); } }); render(); };

  // the background fsync thread (everysec) or the kernel's own flush (no, sped up for the demo)
  setInterval(() => { if (!crashed && policy === 'everysec') fsyncAll(); }, 1000);
  setInterval(() => { if (!crashed && policy === 'no') fsyncAll(); }, 7000);
  $$('input[name="fsync"]').forEach((r) => r.addEventListener('change', () => { policy = r.value; if (policy === 'always') fsyncAll(); }));

  const randomWrite = () => {
    const r = Math.random();
    if (r < 0.35) return ['SET', `user:${1 + ((Math.random() * 3) | 0)}`, names[(Math.random() * names.length) | 0]];
    if (r < 0.65) return ['INCR', 'views'];
    if (r < 0.92) return ['RPUSH', 'queue', `job-${jobN++}`];
    return ['DEL', `user:${1 + ((Math.random() * 3) | 0)}`];
  };
  bWrite.addEventListener('click', async () => {
    if (crashed || busy) return;
    busy = true;
    for (let i = 0; i < 6 && !crashed; i++) {
      const a = randomWrite();
      apply(data, a);
      append(a, policy === 'always');
      render();
      say(`+OK sent after write()${policy === 'always' ? ' and fsync()' : ', fsync ' + (policy === 'everysec' ? 'within 1s' : 'whenever the OS decides')}`);
      await sleep(260);
    }
    busy = false;
  });
  bCrash.addEventListener('click', () => {
    if (crashed) return;
    crashed = true;
    const lost = lines.filter((l) => !l.synced);
    lost.forEach((l) => { l.lost = true; l.el.classList.add('lost'); });
    const partial = encodeCommand(['SET', 'user:9', 'in-flight']);
    const cut = partial.slice(0, 11 + ((Math.random() * 12) | 0));
    tornBytes = byteLen(cut);
    const tear = document.createElement('div'); tear.className = 'tear';
    const torn = document.createElement('div'); torn.className = 'ln torn'; torn.textContent = show(cut);
    tape.append(torn, tear);
    tape.scrollTop = tape.scrollHeight;
    if (!reduced) document.querySelector('.aof').animate(
      [{ transform: 'translate(0,0)' }, { transform: 'translate(-6px,2px)' }, { transform: 'translate(5px,-3px)' }, { transform: 'translate(-3px,1px)' }, { transform: 'none' }],
      { duration: 320 });
    say(`⚡ Power lost mid-write. ${lost.length} acknowledged write${lost.length === 1 ? ' was' : 's were'} only in the page cache (fsync=${policy}). The file ends in ${tornBytes} bytes of a half-written command.`, 'bad');
    bWrite.disabled = bCrash.disabled = bRewrite.disabled = true;
    bRecover.disabled = false;
    render();
  });
  bRecover.addEventListener('click', async () => {
    const lostN = lines.filter((l) => l.lost).length;
    const gone = [...tape.querySelectorAll('.lost, .torn, .tear')];
    await Promise.all(gone.map((el) => reduced ? null : el.animate([{ opacity: 1, height: el.offsetHeight + 'px' }, { opacity: 0, height: '0px' }], { duration: 400, fill: 'forwards' }).finished));
    gone.forEach((el) => el.remove());
    lines = lines.filter((l) => !l.lost);
    const cutBytes = tornBytes; tornBytes = 0;
    data = new Map();
    lines.forEach((l) => apply(data, l.args));
    crashed = false;
    bWrite.disabled = bCrash.disabled = bRewrite.disabled = false;
    bRecover.disabled = true;
    say(`Restarted. Replayed ${lines.length} commands, truncated the ${cutBytes}-byte partial tail (never acknowledged). Acknowledged writes lost: ${lostN}${policy === 'always' ? ' (fsync=always never loses an OK)' : ''}.`, 'good');
    render();
  });
  bRewrite.addEventListener('click', async () => {
    if (crashed || busy || !lines.length) return;
    busy = true;
    const oldN = lines.length, oldBytes = lines.reduce((s, l) => s + l.bytes, 0);
    const olds = [...tape.children];
    if (!reduced) await Promise.all(olds.map((el, i) => el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scaleY(0.2)' }], { duration: 300, delay: i * 12, fill: 'forwards' }).finished));
    tape.replaceChildren(); lines = [];
    for (const [k, v] of data) {
      const l = append(Array.isArray(v) ? ['RPUSH', k, ...v] : ['SET', k, v], true);
      l.el.className = 'ln compacted';
      await sleep(70);
    }
    const newBytes = lines.reduce((s, l) => s + l.bytes, 0);
    say(`BGREWRITEAOF: ${oldN} commands (${oldBytes} B) → ${lines.length} (${newBytes} B). Written to a temp file on another thread, fsynced, atomically renamed.`, 'good');
    render();
    busy = false;
  });
  render();
}

/* =====================================================================
   11. Benchmarks: every figure comes from bench-data.js, which
       scripts/site_bench_data.py generates from bench/results/*.csv.
   ===================================================================== */
{
  const bench = $('#bench'), legend = $('#benchLegend'), caption = $('#benchCaption'), lat = $('#latTable');
  const segs = $$('.bench-ctl .seg');
  const NAMES = Object.keys(BENCH.current.clone.p16);
  const C = BENCH.current, P = BENCH.profile;
  const VIEWS = {
    p16: { series: [['redis', 'Redis 7.4', C.redis.p16], ['after', `ElZer0 ${C.label}`, C.clone.p16]],
      caption: 'Pipeline depth 16 · 50 clients · 4 benchmark threads · 5,000,000 requests per test. Here the servers\' CPU work is what\'s measured.' },
    p1: { series: [['redis', 'Redis 7.4', C.redis.p1], ['after', `ElZer0 ${C.label}`, C.clone.p1]],
      caption: 'No pipelining · 50 clients · 1 benchmark thread · 200,000 requests per test. Every request is a network round trip, so both servers hit the same ceiling.' },
    profile: { series: [['redis', 'Redis 7.4', P.redis], ['before', 'ElZer0 before profiling', P.before], ['after', 'ElZer0 after', P.after]],
      caption: 'Pipeline depth 16, same settings · ElZer0 before and after the JFR-driven fixes. The Redis bar comes from the "after" run.' },
  };
  const ms = (v) => v.toFixed(3);
  const render = (view, animate) => {
    const { series, caption: text } = VIEWS[view];
    const first = series[0][2], last = series[series.length - 1][2];
    const max = Math.max(...series.flatMap(([, , d]) => NAMES.map((n) => d[n].rps)));
    legend.innerHTML = series.map(([cls, label]) => `<span role="columnheader"><i class="sw sw--${cls}"></i>${label}</span>`).join('');
    $$('.brow', bench).forEach((r) => r.remove());
    NAMES.forEach((name) => {
      const row = document.createElement('div');
      row.className = 'brow'; row.setAttribute('role', 'row');
      const bars = series.map(([cls, label, d], i) => {
        let text = `${fmtCompact(d[name].rps)} req/s`;
        if (i === series.length - 1) {
          const base = view === 'profile' ? series[1][2][name].rps : first[name].rps;
          const pct = Math.round((d[name].rps / base - 1) * 100);
          text += view === 'profile' ? ` · ${pct >= 0 ? '+' : ''}${pct}% vs before` : ` · ${Math.round(d[name].rps / first[name].rps * 100)}% of Redis`;
        }
        return `<div class="bbar bbar--${cls}" style="width:${(d[name].rps / max) * 82}%" role="cell" aria-label="${label}: ${text}"><span>${text}</span></div>`;
      }).join('');
      row.innerHTML = `<p class="brow__name" role="rowheader">${name}</p><div class="brow__bars">${bars}</div>`;
      bench.append(row);
      if (animate && !reduced) $$('.bbar', row).forEach((b, i) => b.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 -400px 0 0)' }], { duration: 520, delay: i * 60, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }));
    });
    caption.textContent = text;
    const head = series.map(([, label]) => `<th scope="col">${label} p50</th><th scope="col">${label} p99</th>`).join('');
    lat.innerHTML = `<thead><tr><th scope="col">test</th>${head}</tr></thead><tbody>` + NAMES.map((n) =>
      `<tr><th scope="row">${n}</th>` + series.map(([, , d], i) => {
        const better = i === series.length - 1 && series.length === 2 && d[n].p99 > first[n].p99 ? ' class="lat--worse"' : '';
        return `<td>${ms(d[n].p50)}</td><td${better}>${ms(d[n].p99)}</td>`;
      }).join('') + '</tr>').join('') + '</tbody>';
    void last;
  };
  segs.forEach((b) => b.addEventListener('click', () => {
    segs.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render(b.dataset.view, true);
  }));
  render('p16', false);

  const METHOD = [
    ['machine', 'Intel Core i5-12500H laptop (12 cores, 16 threads), 16 GB RAM, Windows 11 Home'],
    ['docker', 'Docker Desktop 29.9, WSL2 VM with 16 vCPUs and 7.6 GiB, Linux 6.6'],
    ['redis', 'redis:7.4 image (7.4.12), persistence off: --save "" --appendonly no'],
    ['elzer0', 'eclipse-temurin:21-jre (OpenJDK 21), -Xms1g -Xmx1g, AOF off, one JIT warm-up pass before measuring'],
    ['client', 'redis-benchmark 7.4 in a third container on the same Docker network, 50 clients, default 3-byte values'],
    ['runs', 'No pipelining: 1 thread, 200,000 requests per test. Pipeline 16: 4 threads, 5,000,000 requests per test. One run per configuration, no averaging'],
    ['precision', 'With --threads, redis-benchmark times runs in 250 ms steps, so pipelined results move in steps of about 7%'],
    ['builds', `Current: ${C.label} (backpressure, buffer limits and AUTH included). Before/after: the commits around the profiling fixes`],
  ];
  $('#methodList').innerHTML = METHOD.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
}

/* =====================================================================
   11b. Architecture map: the Java classes a request passes through.
   ===================================================================== */
{
  const svg = $('#archSvg');
  const SRC = 'https://github.com/ManishAdithya/ElZer0/blob/main/src/main/java/io/github/manishadithya/redis/';
  const W = 170, H = 64;
  const N = [
    ['tcp', 20, 228, 'TCP connections', 'server/Client.java', 'One Client per socket: input and output ByteBufs, parser state, subscriptions, BLPOP and MULTI state. Slow readers are paused; clients past a buffer limit are closed.'],
    ['loop', 220, 228, 'NIO Selector loop', 'server/RedisServer.java', 'One thread, one Selector. Accepts connections (maxclients, protected mode), reads 16 KB per ready socket, and before sleeping writes the AOF, then every reply. Runs the cron (active expiry, auto-rewrite) 10 times a second.'],
    ['writer', 220, 96, 'RESP writer', 'protocol/RespWriter.java', 'Encodes replies into the client\'s output ByteBuf, with cached headers for small lengths. The loop flushes them once per iteration; OP_WRITE only while a backlog remains.'],
    ['parser', 420, 96, 'RESP2 parser', 'protocol/RespParser.java', 'A resumable state machine over the client\'s input ByteBuf: commands split across reads, pipelines, inline commands, and hard limits on every length.'],
    ['disp', 420, 228, 'Command dispatcher', 'server/CommandDispatcher.java', 'Looks up the command, checks arity, AUTH, subscribed mode and MULTI queueing, runs it, sends writes to the AOF, then wakes clients blocked on keys it touched. Applies backpressure to clients that don\'t read.'],
    ['reg', 620, 14, 'Command registry', 'command/CommandRegistry.java', '58 commands in an open-addressing table hashed over the raw bytes with ASCII case folding: no String or allocation per lookup.'],
    ['db', 620, 108, 'Database', 'store/Database.java', 'HashMap from binary-safe ByteString keys to byte[], RedisList, RedisHash or RedisSet, plus the ExpireTable. Lazy expiry on every lookup; active sampling from the cron.'],
    ['pubsub', 620, 200, 'Pub/Sub', 'server/PubSub.java', 'Channel and pattern subscriptions. PUBLISH appends the message to every matching subscriber\'s output buffer, subject to the pub/sub output limit.'],
    ['block', 620, 292, 'Blocking manager', 'server/BlockingManager.java', 'BLPOP/BRPOP waiters in per-key FIFO queues plus a deadline set that bounds the select() timeout. A push marks the key ready; waiters are served after that command completes.'],
    ['aof', 420, 400, 'Append-only file', 'persistence/AppendOnlyFile.java', 'Writes are buffered and written once per loop iteration, before that iteration\'s replies (group commit). fsync always, everysec (background thread) or no. Stores absolute expiry times.'],
    ['rewrite', 620, 400, 'AOF rewriter', 'persistence/AofRewriter.java', 'BGREWRITEAOF: a background thread serializes the snapshot taken on the loop thread (one command per key, 64 items per command), then the file is swapped atomically.'],
    ['loader', 220, 400, 'AOF loader', 'persistence/AofLoader.java', 'At startup, replays the AOF through the dispatcher before the port opens. Cuts a torn last command or an unfinished MULTI; refuses corruption in the middle.'],
  ].map(([id, x, y, name, file, desc]) => ({ id, x, y, name, file, desc }));
  const byId = Object.fromEntries(N.map((n) => [n.id, n]));
  const E = [
    ['tcp', 'loop', 'bytes in · out', true], ['loop', 'parser', 'read() 16 KB'], ['parser', 'disp', 'args'],
    ['disp', 'reg', 'lookup'], ['disp', 'db', 'execute'], ['disp', 'pubsub', 'PUBLISH'], ['disp', 'block', 'BLPOP · push'],
    ['disp', 'aof', 'writes'], ['aof', 'rewrite', 'BGREWRITEAOF'], ['loader', 'disp', 'replay'],
    ['disp', 'writer', 'replies'], ['writer', 'loop', 'flush'],
  ];
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); parent?.append(e); return e; };
  // point where the segment from a box's center towards (tx, ty) leaves the box
  const exit = (n, tx, ty) => {
    const cx = n.x + W / 2, cy = n.y + H / 2, dx = tx - cx, dy = ty - cy;
    const t = Math.min(Math.abs((W / 2) / (dx || 1e-9)), Math.abs((H / 2) / (dy || 1e-9)));
    return [cx + dx * t, cy + dy * t];
  };
  const defs = el('defs', {}, svg);
  const marker = el('marker', { id: 'archArrow', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' }, defs);
  el('path', { d: 'M0,0 L10,5 L0,10 z', class: 'archmap__head' }, marker);
  const edges = E.map(([a, b, label, both]) => {
    const A = byId[a], B = byId[b];
    const [x1, y1] = exit(A, B.x + W / 2, B.y + H / 2), [x2, y2] = exit(B, A.x + W / 2, A.y + H / 2);
    const g = el('g', { class: 'archmap__edge' }, svg);
    const line = el('line', { x1, y1, x2, y2, 'marker-end': 'url(#archArrow)' }, g);
    if (both) line.setAttribute('marker-start', 'url(#archArrow)');
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const t = el('text', { x: mx, y: my - 6, 'text-anchor': 'middle', class: 'archmap__label' }, g);
    t.textContent = label;
    return { a, b, g };
  });
  const info = { pkg: $('#archPkg'), name: $('#archName'), desc: $('#archDesc'), link: $('#archLink') };
  const nodes = N.map((n) => {
    const a = el('a', { href: SRC + n.file, class: 'archmap__node', tabindex: '0', 'aria-label': `${n.name}: ${n.file}` }, svg);
    el('rect', { x: n.x, y: n.y, width: W, height: H }, a);
    const t1 = el('text', { x: n.x + 12, y: n.y + 27, class: 'archmap__name' }, a); t1.textContent = n.name;
    const t2 = el('text', { x: n.x + 12, y: n.y + 47, class: 'archmap__file' }, a); t2.textContent = n.file.split('/')[1];
    const on = () => {
      svg.classList.add('is-focus');
      nodes.forEach((m) => m.a.classList.toggle('is-on', m.n === n));
      edges.forEach((e) => {
        const hit = e.a === n.id || e.b === n.id;
        e.g.classList.toggle('is-on', hit);
        if (hit) nodes.forEach((m) => { if (m.n.id === (e.a === n.id ? e.b : e.a)) m.a.classList.add('is-near'); });
      });
      info.pkg.textContent = n.file.split('/')[0] + '/';
      info.name.textContent = n.name;
      info.desc.textContent = n.desc;
      info.link.href = SRC + n.file;
      info.link.textContent = `Open ${n.file.split('/')[1]} ↗`;
    };
    a.addEventListener('pointerenter', () => { nodes.forEach((m) => m.a.classList.remove('is-near')); on(); });
    a.addEventListener('focus', () => { nodes.forEach((m) => m.a.classList.remove('is-near')); on(); });
    return { n, a };
  });
  svg.setAttribute('viewBox', '0 0 810 480');
}

/* =====================================================================
   11c. Command reference (data in commands.js, checked against the Java)
   ===================================================================== */
{
  const list = $('#crefList'), search = $('#crefSearch'), count = $('#crefCount');
  list.innerHTML = REFERENCE.map((c, i) => `
    <details class="cref__item" data-i="${i}">
      <summary><span class="cref__name">${c.name}</span><span class="cref__group">${c.group}</span><span class="cref__syn">${esc(c.syntax)}</span></summary>
      <div class="cref__body">
        <p>${esc(c.summary)}</p>
        <dl class="cref__facts">
          <div><dt>returns</dt><dd>${esc(c.returns)}</dd></div>
          <div><dt>complexity</dt><dd>${esc(c.complexity)}</dd></div>
          <div><dt>source</dt><dd><a href="${GROUP_FILES[c.group]}">${GROUP_FILES[c.group].split('/').pop()} ↗</a></dd></div>
        </dl>
        <div class="cref__ex"><code>${esc(c.example)}</code>${c.run
          ? `<button class="btn btn--paper cref__run" type="button" data-i="${i}" aria-label="Run ${esc(c.example)} in the browser console">Run ▸</button>`
          : '<span class="cref__tag">JAVA ONLY</span>'}</div>
        ${c.note ? `<p class="cref__note">${esc(c.note)}</p>` : ''}
      </div>
    </details>`).join('');
  const items = $$('.cref__item', list);
  const hay = REFERENCE.map((c) => [c.name, c.group, c.syntax, c.summary, c.returns, c.complexity].join(' ').toLowerCase());
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    items.forEach((it, i) => { const hit = !q || q.split(/\s+/).every((w) => hay[i].includes(w)); it.hidden = !hit; if (hit) shown++; });
    count.textContent = `${shown} of ${REFERENCE.length} commands`;
  };
  search.addEventListener('input', filter);
  list.addEventListener('click', (e) => {
    const b = e.target.closest('.cref__run');
    if (b) dispatchEvent(new CustomEvent('elzer0:run', { detail: REFERENCE[+b.dataset.i].example }));
  });
  filter();
}

/* =====================================================================
   12. Misc: write-head reveal for big blocks, copy buttons
   ===================================================================== */
$$('.console, .stream, .lab, .blpop, .aof, .anatomy, .bench, .inspector, .archmap, .trades, .scope').forEach((el) => el.classList.add('print'));
$$('.cmd').forEach((c) => {
  const b = $('.copy', c);
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('code', c).textContent); b.textContent = 'copied'; b.classList.add('done'); }
    catch { b.textContent = 'select it'; }
    setTimeout(() => { b.textContent = 'copy'; b.classList.remove('done'); }, 1400);
  });
});
