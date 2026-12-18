// The restaurant: a hands-on version of the "one waiter" story, driving the real 3D world.
//
// Each button sends one order into the ring. It waits there until the white comet (the one
// thread) reaches it, which is when it is carried out: the order pad (memory) changes, the
// kitchen notebook (the AOF) gets a line if it is switched on, and the answer flies back to
// the button. A row of five steps shows where the latest order is.
//
// Everything is said in plain words; Engineer mode adds the real commands and the server's
// raw replies. The commands behave like ElZer0's: SET replies OK, GET returns the value or
// nil, INCR counts up from 0, DEL replies how many keys it removed. Only changes are
// written in the notebook.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function startDiner() {
  const box = $('#diner');
  if (!box) return;
  const pad = $('#dinerPad'), log = $('#dinerLog'), say = $('#dinerSay'), stats = $('#dinerStats');
  const steps = $$('#dinerSteps li');
  const aof = $('#dinerAof');
  const mem = new Map();
  const notebook = [];                 // commands, as the AOF stores them
  let waiting = 0, served = 0, busy = false, latest = 0;
  const eng = () => document.documentElement.dataset.mode === 'engineer';
  const world = () => window.__world || null;

  // ---- plain words for each command and its result
  const titleOf = (cmd) => ({ SET: 'Save a name', GET: 'Read it back', INCR: 'Count a visit', DEL: 'Forget the name' }[cmd.split(' ')[0]] || cmd);
  const plainLine = (cmd) => {
    const [op, key, val] = cmd.split(' ');
    return op === 'SET' ? `saved ${key} = ${val}` : op === 'INCR' ? `${key} + 1` : op === 'DEL' ? `removed ${key}` : cmd;
  };
  const plainReply = (cmd, r) => {
    const [op] = cmd.split(' ');
    if (op === 'SET') return 'saved';
    if (op === 'GET') return r.value === null ? 'nothing saved' : r.value;
    if (op === 'INCR') return `${r.value} visit${r.value === 1 ? '' : 's'}`;
    if (op === 'DEL') return r.value ? 'forgotten' : 'nothing to forget';
    return r.raw;
  };
  const replyText = (cmd, r) => (eng() ? r.raw : plainReply(cmd, r));

  const paint = () => {
    stats.textContent = eng() ? `${waiting} waiting · ${served} served` : `${waiting} in line · ${served} done`;
    pad.innerHTML = mem.size
      ? [...mem].map(([k, v]) => `<li data-key="${esc(k)}"><span>${esc(k)}</span><b>${esc(eng() ? (typeof v === 'number' ? v : `"${v}"`) : v)}</b></li>`).join('')
      : `<li class="is-empty">${eng() ? '(empty)' : 'nothing saved yet'}</li>`;
    log.innerHTML = notebook.length
      ? notebook.slice(-6).map((c) => `<li>${esc(eng() ? c : plainLine(c))}</li>`).join('')
      : `<li class="is-empty">${aof.checked ? (eng() ? '(empty)' : 'nothing written yet') : 'switched off'}</li>`;
  };
  const flashKey = (k) => {
    const li = pad.querySelector(`[data-key="${CSS.escape(k)}"]`);
    if (li) { li.classList.add('is-new'); setTimeout(() => li.classList.toggle('is-new', false), 900); }
  };
  const narrate = (html) => { say.innerHTML = html; };
  // the five steps: done ones are ticked, the current one glows
  const step = (n) => steps.forEach((li, i) => { li.classList.toggle('is-done', i < n); li.classList.toggle('is-now', i === n); });
  step(-1);

  // what the server does when the waiter reaches the order
  const run = (cmd) => {
    const [op, key, val] = cmd.split(' ');
    let raw, value = null, write = false;
    if (op === 'SET') { mem.set(key, val); raw = 'OK'; write = true; }
    else if (op === 'GET') { value = mem.has(key) ? mem.get(key) : null; raw = value === null ? '(nil)' : `"${value}"`; }
    else if (op === 'INCR') { value = Number(mem.get(key) ?? 0) + 1; mem.set(key, value); raw = `(integer) ${value}`; write = true; }
    else if (op === 'DEL') { value = mem.delete(key) ? 1 : 0; raw = `(integer) ${value}`; write = value === 1; }
    if (write && aof.checked) notebook.push(cmd);
    return { raw, value, write };
  };

  // what the narrator says when the waiter carries the order out
  const servedLine = (cmd, r) => {
    const [op, key, val] = cmd.split(' ');
    const book = r.write && aof.checked;
    if (eng()) {
      return `<code>${esc(cmd)}</code> runs on the event-loop thread${r.write ? ' and changes the HashMap' : ''}${book ? '; the command is appended to the AOF, which is flushed before the reply is sent' : ''}.`;
    }
    const note = book ? ' It is also <b>written in the kitchen notebook</b> first, before anyone is told it is done.' : r.write ? ' The notebook is off, so nothing is written down.' : '';
    if (op === 'SET') return `The waiter writes <b>${esc(key)} → ${esc(val)}</b> on the order pad.${note}`;
    if (op === 'GET') return r.value === null ? `The waiter looks for <b>${esc(key)}</b> on the order pad and finds nothing.` : `The waiter looks up <b>${esc(key)}</b> on the order pad: it says <b>${esc(r.value)}</b>.${note}`;
    if (op === 'INCR') return `The waiter adds one to <b>${esc(key)}</b>: it is now <b>${r.value}</b>.${note}`;
    if (op === 'DEL') return r.value ? `The waiter crosses <b>${esc(key)}</b> off the order pad.${note}` : `There is no <b>${esc(key)}</b> on the order pad, so there is nothing to cross off.`;
    return '';
  };

  const send = (btn, cmd, { quiet = false } = {}) => {
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const id = ++latest;
    const mine = () => !quiet && id === latest;  // the tracker follows the most recent order
    waiting++; paint();
    if (mine()) {
      step(0);
      narrate(eng() ? `The client sends <code>${esc(cmd)}</code> to the server.` : `Your order, <b>${esc(titleOf(cmd).toLowerCase())}</b>, is on its way to the server.`);
    }
    let result = null;
    const onArrive = () => {
      if (!mine()) return;
      step(1);
      narrate(eng() ? 'It waits in the query buffer until the event loop gets to this client.' : 'It waits on the ring for its turn. The white comet is the only waiter, and it takes orders one at a time, in the order it reaches them.');
    };
    const onServe = () => {
      waiting--; served++;
      result = run(cmd);
      paint();
      if (result.write) flashKey(cmd.split(' ')[1]);
      if (mine()) {
        step(2);
        narrate(servedLine(cmd, result));
        setTimeout(() => {
          if (!mine()) return;
          step(3);
          narrate(eng() ? `The reply <code>${esc(result.raw)}</code> goes back over the socket.` : `The answer, <b>${esc(plainReply(cmd, result))}</b>, flies back to your button.`);
        }, 1100);
      }
      return replyText(cmd, result);
    };
    const onReply = () => {
      if (!mine()) return;
      step(5);
      narrate(eng()
        ? `Done: <code>${esc(cmd)}</code> → <code>${esc(result.raw)}</code>, one trip round the loop.`
        : `<b>Done.</b> You asked to ${esc(titleOf(cmd).toLowerCase())} and got back <b>${esc(plainReply(cmd, result))}</b>. That is one trip round the loop.`);
      btn.classList.add('is-answered');
      setTimeout(() => btn.classList.toggle('is-answered', false), 900);
    };
    const w = world();
    const label = eng() ? cmd : titleOf(cmd);
    if (w && w.order({ x, y, label, onArrive, onServe, onReply, small: quiet })) return;
    // no 3D world: the same story on timers
    setTimeout(onArrive, 600);
    setTimeout(onServe, 1600);
    setTimeout(onReply, 3200);
  };

  $$('[data-cmd]', box).forEach((b) => b.addEventListener('click', () => { if (!busy) send(b, b.dataset.cmd); }));

  $('#dinerRush').addEventListener('click', (e) => {
    if (busy) return;
    const b = e.currentTarget;
    const before = served;
    step(-1);
    narrate(eng()
      ? '<b>30 clients at once.</b> One event loop serves them in turn, with no locks and no second thread.'
      : '<b>Rush hour:</b> 30 orders arrive at once, and there is still only one waiter. Watch the line on the ring shrink as the comet goes round, one order after another.');
    for (let i = 0; i < 30; i++) setTimeout(() => send(b, 'INCR visits', { quiet: true }), i * 45);
    const check = setInterval(() => {
      if (served - before >= 30) {
        clearInterval(check);
        narrate(eng()
          ? `<b>Done.</b> 30 <code>INCR visits</code> served one at a time; <code>visits</code> is ${mem.get('visits')}.`
          : `<b>All 30 served</b>, one at a time, by the same waiter. The visit counter now says <b>${mem.get('visits')}</b>.`);
      }
    }, 200);
  });

  $('#dinerPlug').addEventListener('click', () => {
    if (busy) return;
    busy = true;
    step(-1);
    box.classList.add('is-dark');
    world()?.setPower(false);
    mem.clear(); paint();
    narrate(eng()
      ? '<b>Process killed.</b> Everything in memory is gone.'
      : '<b>Power cut!</b> Memory forgets everything when the power goes: the order pad is now empty.');
    setTimeout(() => {
      world()?.setPower(true);
      box.classList.toggle('is-dark', false);
      if (!aof.checked || !notebook.length) {
        narrate(aof.checked
          ? '<b>Power back.</b> The notebook is empty, so there is nothing to restore. Save something first, then try again.'
          : '<b>Power back, but everything is lost.</b> The kitchen notebook was switched off, so nothing had been written down. Switch it on and try again.');
        busy = false; paint();
        return;
      }
      // replay the notebook, line by line, the way ElZer0 replays its AOF on start
      narrate(eng()
        ? `<b>Restart.</b> Replaying the AOF: ${notebook.length} command${notebook.length > 1 ? 's' : ''}…`
        : `<b>Power back.</b> The waiter reads the kitchen notebook from the top and redoes every line: ${notebook.length} so far…`);
      const lines = [...notebook];
      notebook.length = 0;
      let i = 0;
      const next = () => {
        if (i >= lines.length) {
          narrate(eng()
            ? `<b>Recovered.</b> ${lines.length} command${lines.length > 1 ? 's' : ''} replayed from the AOF.`
            : '<b>Everything is back</b>, rebuilt from the notebook. This is exactly what ElZer0 does when it restarts after a crash.');
          busy = false; paint();
          return;
        }
        const cmd = lines[i++];
        run(cmd);
        paint();
        flashKey(cmd.split(' ')[1]);
        world()?.glow();
        setTimeout(next, Math.max(90, 700 / lines.length));
      };
      setTimeout(next, 500);
    }, 1600);
  });

  aof.addEventListener('change', () => {
    narrate(aof.checked
      ? (eng() ? '<b>appendonly yes.</b> Every write is appended to the AOF before its reply.' : '<b>Notebook on.</b> Every change is written down before the answer goes out, so it survives a power cut.')
      : (eng() ? '<b>appendonly no.</b> Writes live only in memory.' : '<b>Notebook off.</b> Changes now live only in memory. Faster, but a power cut loses them.'));
    paint();
  });
  addEventListener('elzer0:mode', paint);
  paint();
}
