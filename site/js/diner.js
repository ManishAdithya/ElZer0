// The restaurant: a hands-on version of the "one waiter" story, driving the real 3D world.
//
// Each order button sends a labelled request into the ring. It waits there until the white
// comet (the one thread) reaches it, which is when it runs: the order pad (memory) changes,
// the kitchen notebook (the AOF) gets a line if it is switched on, and the answer flies back
// to the button. Rush hour sends 30 at once to show one waiter clearing a queue in a single
// trip. Pulling the plug wipes memory; with the notebook on, replaying it brings it all back.
//
// The commands behave like ElZer0's: SET replies OK, GET returns the value or (nil), INCR
// counts from 0, DEL replies how many keys it removed. Only writes go in the notebook.
const $ = (s, r = document) => r.querySelector(s);

export function startDiner() {
  const box = $('#diner');
  if (!box) return;
  const pad = $('#dinerPad'), log = $('#dinerLog'), say = $('#dinerSay'), stats = $('#dinerStats');
  const aof = $('#dinerAof');
  const mem = new Map();
  const notebook = [];
  let waiting = 0, served = 0, busy = false;

  const world = () => window.__world || null;
  const paint = () => {
    stats.textContent = `${waiting} waiting · ${served} served`;
    pad.innerHTML = mem.size
      ? [...mem].map(([k, v]) => `<li data-key="${k}"><span>${k}</span><b>${v}</b></li>`).join('')
      : '<li class="is-empty">empty</li>';
    log.innerHTML = notebook.length
      ? notebook.slice(-6).map((l) => `<li>${l}</li>`).join('')
      : `<li class="is-empty">${aof.checked ? 'nothing written yet' : 'switched off'}</li>`;
  };
  const flashKey = (k) => {
    const li = pad.querySelector(`[data-key="${CSS.escape(k)}"]`);
    if (li) { li.classList.add('is-new'); setTimeout(() => li.classList.toggle('is-new', false), 900); }
  };
  const narrate = (text) => { say.innerHTML = text; };

  // what the server does when the waiter reaches the order
  const run = (cmd) => {
    const [op, key, val] = cmd.split(' ');
    let reply, write = false;
    if (op === 'SET') { mem.set(key, `"${val}"`); reply = '+OK'; write = true; }
    else if (op === 'GET') reply = mem.has(key) ? mem.get(key) : '(nil)';
    else if (op === 'INCR') { const n = Number(mem.get(key) ?? 0) + 1; mem.set(key, String(n)); reply = `(integer) ${n}`; write = true; }
    else if (op === 'DEL') { const had = mem.delete(key); reply = `(integer) ${had ? 1 : 0}`; write = had; }
    if (write && aof.checked) notebook.push(cmd);
    return { reply, write };
  };

  const send = (btn, cmd, { quiet = false } = {}) => {
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    waiting++; paint();
    if (!quiet) narrate(`<b>1 / 5</b> Your app sends <code>${cmd}</code>. Watch the orange order fly to the ring.`);
    let result = null;
    const onArrive = () => { if (!quiet) narrate(`<b>2 / 5</b> It waits on the ring. The waiter, the white comet, takes orders strictly in turn.`); };
    const onServe = () => {
      waiting--; served++;
      result = run(cmd);
      paint();
      if (result.write) flashKey(cmd.split(' ')[1]);
      if (!quiet) {
        narrate(result.write && aof.checked
          ? `<b>3 / 5</b> The waiter reaches it and runs it: the order pad (memory) changes, and the change is <b>written in the notebook</b> before any answer goes out.`
          : `<b>3 / 5</b> The waiter reaches it and runs it${result.write ? ': the order pad (memory) changes. The notebook is off, so nothing is written to disk.' : '. Reading changes nothing, so nothing is written down.'}`);
      }
      if (!quiet) setTimeout(() => narrate(`<b>4 / 5</b> The answer <code>${result.reply}</code> flies back to your app, in blue.`), 1000);
      return result.reply;
    };
    const onReply = () => {
      if (quiet) return;
      narrate(`<b>5 / 5</b> The answer <code>${result.reply}</code> is back with your app. One trip round the loop, start to finish.`);
      btn.classList.add('is-answered');
      setTimeout(() => btn.classList.toggle('is-answered', false), 700);
    };
    const w = world();
    if (w && w.order({ x, y, label: cmd, onArrive, onServe, onReply, small: quiet })) return;
    // no 3D world: the same story on timers
    setTimeout(onArrive, 500);
    setTimeout(() => { onServe(); }, 1300);
    setTimeout(onReply, 2100);
  };

  box.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => { if (!busy) send(b, b.dataset.cmd); }));

  $('#dinerRush').addEventListener('click', (e) => {
    if (busy) return;
    const b = e.currentTarget;
    const before = served;
    narrate('<b>Rush hour.</b> Thirty orders at once, and still only one waiter. Watch the queue on the ring empty as the comet sweeps round, one order after another, with no locks and no second waiter.');
    for (let i = 0; i < 30; i++) setTimeout(() => send(b, 'INCR visits', { quiet: true }), i * 45);
    const check = setInterval(() => {
      const done = served - before;
      if (done >= 30) {
        clearInterval(check);
        narrate(`<b>Done.</b> 30 orders, one waiter, served one at a time: <code>visits</code> is now ${mem.get('visits')}. Real servers do this for hundreds of thousands of orders a second.`);
      }
    }, 200);
  });

  $('#dinerPlug').addEventListener('click', () => {
    if (busy) return;
    busy = true;
    box.classList.add('is-dark');
    world()?.setPower(false);
    mem.clear(); paint();
    narrate('<b>Power cut.</b> Memory is wiped: the order pad is empty. Everything kept only in memory is gone.');
    setTimeout(() => {
      world()?.setPower(true);
      box.classList.toggle('is-dark', false);
      if (!aof.checked || !notebook.length) {
        narrate(aof.checked
          ? '<b>Back on.</b> The notebook is empty, so there is nothing to bring back. Send some orders, then try again.'
          : '<b>Back on, and everything is lost.</b> The kitchen notebook was switched off, so nothing was written down. Switch it on and try again.');
        busy = false; paint();
        return;
      }
      // replay the notebook, line by line, the way ElZer0 replays its AOF on start
      narrate(`<b>Back on.</b> Replaying the kitchen notebook: ${notebook.length} line${notebook.length > 1 ? 's' : ''}…`);
      const lines = [...notebook];
      notebook.length = 0;
      let i = 0;
      const step = () => {
        if (i >= lines.length) {
          narrate(`<b>Everything is back.</b> ${lines.length} line${lines.length > 1 ? 's' : ''} replayed from the notebook. This is what the AOF does when ElZer0 restarts after a crash.`);
          busy = false; paint();
          return;
        }
        const cmd = lines[i++];
        run(cmd);
        paint();
        flashKey(cmd.split(' ')[1]);
        world()?.glow();
        setTimeout(step, Math.max(90, 700 / lines.length));
      };
      setTimeout(step, 500);
    }, 1600);
  });

  aof.addEventListener('change', () => {
    narrate(aof.checked
      ? '<b>Notebook on.</b> Every change is written to disk before its answer goes out, so it survives a power cut.'
      : '<b>Notebook off.</b> Changes live only in memory now. Faster, but a power cut loses them.');
    paint();
  });
  paint();
}
