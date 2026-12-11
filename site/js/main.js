// ElZer0 showcase page. No libraries: View Transitions, Web Animations API, canvas and
// CSS scroll-driven animations. Every interactive section is a small, honest model of
// what the Java server actually does.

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
  const lines = [
    '* Ready to accept connections tcp on 0.0.0.0:6379',
    '* DB loaded from append only file: 0.004 seconds',
    '- Accepted 172.18.0.4:51234',
    '* Background append only file rewriting started',
    '* Background AOF rewrite terminated with success',
    '# active expire: 20 keys sampled, 6 expired, sampling again',
    '* AOF fsync policy: everysec (background thread)',
    '- 1 client unblocked: BLPOP jobs served by RPUSH',
    '- Client closed connection id=7',
  ];
  const stamp = () => {
    const d = new Date();
    const m = d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const t = d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
    return `1:M ${m} ${t} `;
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
  const SEL = '.hero__title, .sec__title, .run__title, .sec__kicker, .hero__lede, .eyebrow, .part h3, .part > p:not(.part__pkg):not(.part__file), .note';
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
  constructor() { this.data = new Map(); this.exp = new Map(); }
  get(k) { // lazy expiry, exactly where the server does it: on lookup
    const e = this.exp.get(k);
    if (e !== undefined && e <= Date.now()) { this.data.delete(k); this.exp.delete(k); }
    return this.data.get(k);
  }
  typed(k, t) { const v = this.get(k); if (v && v.t !== t) throw new RespError(WRONGTYPE); return v; }
  getOrCreate(k, t, make) { let v = this.typed(k, t); if (!v) { v = { t, v: make() }; this.data.set(k, v); } return v; }
  del(k) { const had = this.get(k) !== undefined; this.data.delete(k); this.exp.delete(k); return had; }
  setString(k, s) { this.data.set(k, { t: 'string', v: s }); this.exp.delete(k); }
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
  if (v) v.v = String(n); else db.setString(k, String(n));
  return R.int(n);
};
const pop = (db, a, left) => {
  const l = db.typed(a[1], 'list');
  if (a.length > 3) throw new RespError(SYNTAX);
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
const expire = (db, k, ms) => {
  if (!db.get(k)) return R.int(0);
  if (ms <= 0) { db.del(k); return R.int(1); }
  db.exp.set(k, Date.now() + ms);
  return R.int(1);
};
const ttl = (db, k, div) => {
  if (!db.get(k)) return R.int(-2);
  const e = db.exp.get(k);
  if (e === undefined) return R.int(-1);
  return R.int(Math.round(Math.max(0, e - Date.now()) / div));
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
  set: [-3, (db, a) => {
    let nx = false, xx = false, ms = null;
    for (let i = 3; i < a.length; i++) {
      const o = a[i].toLowerCase();
      if (o === 'nx' && !xx) nx = true;
      else if (o === 'xx' && !nx) xx = true;
      else if ((o === 'ex' || o === 'px') && ms === null && i + 1 < a.length) {
        const v = parseLong(a[++i]);
        if (v <= 0n) throw new RespError("ERR invalid expire time in 'set' command");
        ms = Number(v) * (o === 'ex' ? 1000 : 1);
      } else throw new RespError(SYNTAX);
    }
    const exists = db.get(a[1]) !== undefined;
    if ((nx && exists) || (xx && !exists)) return R.nil;
    db.setString(a[1], a[2]);
    if (ms !== null) db.exp.set(a[1], Date.now() + ms);
    return R.ok;
  }],
  get: [2, (db, a) => { const v = db.typed(a[1], 'string'); return R.bulk(v ? v.v : null); }],
  strlen: [2, (db, a) => { const v = db.typed(a[1], 'string'); return R.int(v ? byteLen(v.v) : 0); }],
  del: [-2, (db, a) => R.int(a.slice(1).filter((k) => db.del(k)).length)],
  exists: [-2, (db, a) => R.int(a.slice(1).filter((k) => db.get(k) !== undefined).length)],
  incr: [2, (db, a) => incrBy(db, a[1], 1n)],
  decr: [2, (db, a) => incrBy(db, a[1], -1n)],
  incrby: [3, (db, a) => incrBy(db, a[1], parseLong(a[2]))],
  decrby: [3, (db, a) => incrBy(db, a[1], -parseLong(a[2]))],
  mget: [-2, (db, a) => R.arr(a.slice(1).map((k) => { const v = db.get(k); return R.bulk(v && v.t === 'string' ? v.v : null); }))],
  mset: [-3, (db, a) => {
    if (a.length % 2 === 0) throw new RespError("ERR wrong number of arguments for 'mset' command");
    for (let i = 1; i < a.length; i += 2) db.setString(a[i], a[i + 1]);
    return R.ok;
  }],
  keys: [2, (db, a) => { const re = globToRe(a[1]); return bulks([...db.data.keys()].filter((k) => db.get(k) && re.test(k))); }],
  dbsize: [1, (db) => R.int([...db.data.keys()].filter((k) => db.get(k)).length)],
  flushall: [-1, (db) => { db.data.clear(); db.exp.clear(); return R.ok; }],
  type: [2, (db, a) => { const v = db.get(a[1]); return R.simple(v ? v.t : 'none'); }],
  expire: [3, (db, a) => expire(db, a[1], Number(parseLong(a[2])) * 1000)],
  pexpire: [3, (db, a) => expire(db, a[1], Number(parseLong(a[2])))],
  ttl: [2, (db, a) => ttl(db, a[1], 1000)],
  pttl: [2, (db, a) => ttl(db, a[1], 1)],
  persist: [2, (db, a) => R.int(db.get(a[1]) && db.exp.delete(a[1]) ? 1 : 0)],
  lpush: [-3, (db, a) => { const l = db.getOrCreate(a[1], 'list', () => []); a.slice(2).forEach((x) => l.v.unshift(x)); return R.int(l.v.length); }],
  rpush: [-3, (db, a) => { const l = db.getOrCreate(a[1], 'list', () => []); l.v.push(...a.slice(2)); return R.int(l.v.length); }],
  lpop: [-2, (db, a) => pop(db, a, true)],
  rpop: [-2, (db, a) => pop(db, a, false)],
  llen: [2, (db, a) => { const l = db.typed(a[1], 'list'); return R.int(l ? l.v.length : 0); }],
  lrange: [4, (db, a) => {
    const l = db.typed(a[1], 'list');
    let s = Number(parseLong(a[2])), e = Number(parseLong(a[3]));
    if (!l) return R.arr([]);
    const n = l.v.length;
    if (s < 0) s += n; if (e < 0) e += n; if (s < 0) s = 0;
    if (s > e || s >= n) return R.arr([]);
    return bulks(l.v.slice(s, Math.min(e, n - 1) + 1));
  }],
  blpop: [-3, (db, a) => {
    for (const k of a.slice(1, -1)) { const l = db.typed(k, 'list'); if (l) { const x = l.v.shift(); db.dropIfEmpty(k, l); return bulks([k, x]); } }
    throw new RespError('ERR this console can\'t park a client: scroll to 04 to watch BLPOP block');
  }],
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
  constructor() { this.db = new MiniStore(); this.inMulti = false; this.queue = []; this.dirty = false; }
  run(a) {
    try { return COMMANDS[a[0].toLowerCase()][1](this.db, a); }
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
      return R.arr(q.map((x) => this.run(x)));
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

  line('l-sys', '# connected to elzer0:6379, a port of the server\'s command layer running in your browser');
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
    });
  };

  form.addEventListener('submit', (e) => { e.preventDefault(); submit(input.value); input.value = ''; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && hIdx > 0) { input.value = history[--hIdx]; e.preventDefault(); }
    if (e.key === 'ArrowDown') { hIdx = Math.min(history.length, hIdx + 1); input.value = history[hIdx] ?? ''; e.preventDefault(); }
  });
  let typing = false;
  $$('#chips .chip').forEach((chip) => chip.addEventListener('click', async () => {
    if (typing) return;
    typing = true;
    const text = chip.textContent;
    input.value = '';
    for (const ch of text) { input.value += ch; await sleep(14); }
    submit(input.value);
    input.value = '';
    typing = false;
  }));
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
   11. Benchmarks
   ===================================================================== */
{
  const rows = [
    ['PING_MBULK', 1427756, 1249688, 1816860], ['SET', 1249375, 1175917, 1537988], ['GET', 1249063, 1249063, 1665556],
    ['INCR', 1249375, 1110371, 1537515], ['LPUSH', 1110371, 1175641, 1537043], ['LPOP', 1051525, 1332978, 1666111],
    ['SADD', 1175641, 1176194, 1537515], ['HSET', 1175641, 1175917, 1537988], ['LRANGE_100', 277146, 434179, 453926],
    ['MSET', 587337, 908265, 999400],
  ];
  const max = 1816860;
  const bench = $('#bench');
  rows.forEach(([name, redis, before, after]) => {
    const row = document.createElement('div');
    row.className = 'brow'; row.setAttribute('role', 'row');
    const bar = (cls, v, label) => `<div class="bbar bbar--${cls}" style="width:${(v / max) * 82}%" role="cell" aria-label="${label}"><span>${label}</span></div>`;
    row.innerHTML = `<p class="brow__name" role="rowheader">${name}</p><div class="brow__bars">` +
      bar('redis', redis, fmtCompact(redis)) + bar('before', before, fmtCompact(before)) +
      bar('after', after, `${fmtCompact(after)} · ${after >= before ? '+' : ''}${Math.round((after / before - 1) * 100)}% vs before`) + '</div>';
    bench.append(row);
  });
}

/* =====================================================================
   12. Misc: write-head reveal for big blocks, copy buttons
   ===================================================================== */
$$('.console, .stream, .lab, .blpop, .aof, .anatomy, .bench').forEach((el) => el.classList.add('print'));
$$('.cmd').forEach((c) => {
  const b = $('.copy', c);
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('code', c).textContent); b.textContent = 'copied'; b.classList.add('done'); }
    catch { b.textContent = 'select it'; }
    setTimeout(() => { b.textContent = 'copy'; b.classList.remove('done'); }, 1400);
  });
});
