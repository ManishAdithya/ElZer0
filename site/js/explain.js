// Two ways to read the site, and plain-English definitions for the jargon.
//
// Simple / Engineer: every element with a data-simple attribute carries both versions of its
// text; the switch in the header swaps them and remembers the choice. Simple is the default,
// for visitors who don't already know Redis.
//
// Definitions: technical terms in the prose get a dotted underline; hovering, focusing or
// tapping one shows a one-line explanation.
const KEY = 'elzer0-mode';
const root = document.documentElement;
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ------------------------------------------------------------ definitions */
const TERMS = [
  [/\bredis-benchmark\b/, "Redis's own speed-testing tool: it fires requests at a server and counts how many it answers per second."],
  [/\bredis-cli\b/, "Redis's own command-line program for typing commands to a server by hand."],
  [/\bJedis\b/, 'A popular Java library that Java programs use to talk to Redis (and so to ElZer0).'],
  [/\bRedis\b(?![-\w])/, 'A well-known open-source in-memory database. ElZer0 speaks the same protocol, so Redis tools work with it.'],
  [/\bRESP2?\b/, 'The Redis protocol: the plain-text format apps and the server use to send commands and replies.'],
  [/\bevent loop\b/i, 'One thread going round and round: check which connections have something to say, handle them one at a time, repeat.'],
  [/\bjava\.nio\b/, "Java's built-in toolkit for handling many network connections without a thread for each."],
  [/\bSelector(\.select\(\))?\b/, 'The java.nio object that watches thousands of network connections at once and says which ones are ready.'],
  [/\bin-memory\b|\bin memory\b/i, 'Kept in RAM rather than on disk, which makes reading and writing extremely fast.'],
  [/\bappend-only file\b|\bAOF\b/, 'A log on disk where every change is written down, so the data can be rebuilt after a crash.'],
  [/\bfsync\b/, 'Forcing the operating system to really put data on the disk, instead of keeping it in a buffer for later.'],
  [/\bTTL\b/, "Time to live: how long a value is kept before it's deleted automatically."],
  [/\bpipelin(?:e|es|ed|ing)\b/i, 'Sending many commands in one go without waiting for each reply: much faster over a network.'],
  [/\bbackpressure\b/i, "Slowing down a client that isn't reading its replies, so its unread answers can't fill up memory."],
  [/\bHashMap\b|\bhash table\b/, 'A structure that finds a value from its name (its key) almost instantly, however many there are.'],
  [/\bsocket\b/i, 'One network connection between an app and the server.'],
  [/\bthread\b/i, 'A single line of work inside a program. ElZer0 runs every command on just one.'],
  [/\bclients?\b/i, 'Any program connected to the server and sending it commands.'],
];
const PROSE = ['.hero__lede', '.chapter__lede', '.slide__copy > p:not(.slide__src):not(.slide__n)', '.analogy dd', '.sec__kicker',
  '.feat > p', '.part > p:not(.part__pkg):not(.part__file)', '.trade > p:not(.part__pkg)', '.note'].join(', ');

const wrapTerms = (el) => {
  const used = new Set();
  // whole <code> elements that are a term, such as <code>Selector</code>
  el.querySelectorAll('code').forEach((c) => {
    const t = TERMS.findIndex(([re]) => { const m = c.textContent.match(re); return m && m[0].length >= c.textContent.trim().length - 2; });
    if (t >= 0 && !used.has(t)) { used.add(t); c.classList.add('def'); c.dataset.def = TERMS[t][1]; c.tabIndex = 0; }
  });
  // terms inside plain text: the first of each per element
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('code, a, button, .def, kbd') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    let text = node.textContent, cur = node;
    for (let t = 0; t < TERMS.length; t++) {
      if (used.has(t)) continue;
      const m = text.match(TERMS[t][0]);
      if (!m) continue;
      used.add(t);
      const before = cur.splitText(m.index);
      const after = before.splitText(m[0].length);
      const span = document.createElement('span');
      span.className = 'def';
      span.dataset.def = TERMS[t][1];
      span.tabIndex = 0;
      span.textContent = before.textContent;
      before.replaceWith(span);
      cur = after; text = after.textContent;
      t = -1; // look again in the rest of the text
    }
  });
};

const tip = document.createElement('div');
tip.className = 'gloss';
tip.setAttribute('role', 'tooltip');
tip.id = 'gloss';
let tipFor = null;
const showTip = (el) => {
  if (!tip.isConnected) document.body.appendChild(tip);
  tipFor = el;
  tip.innerHTML = `<b>${el.textContent.trim()}</b>${el.dataset.def}`;
  el.setAttribute('aria-describedby', 'gloss');
  tip.classList.add('show');
  const r = el.getBoundingClientRect(), w = Math.min(300, innerWidth - 24);
  tip.style.width = w + 'px';
  const left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
  const below = r.bottom + 10 + tip.offsetHeight < innerHeight;
  tip.style.left = left + 'px';
  tip.style.top = (below ? r.bottom + 10 : r.top - tip.offsetHeight - 10) + 'px';
};
const hideTip = () => { tip.classList.remove('show'); tipFor?.removeAttribute('aria-describedby'); tipFor = null; };
document.addEventListener('pointerover', (e) => { const t = e.target.closest?.('.def'); if (t) showTip(t); });
document.addEventListener('pointerout', (e) => { if (e.target.closest?.('.def') && !e.relatedTarget?.closest?.('.def')) hideTip(); });
document.addEventListener('focusin', (e) => { if (e.target.classList?.contains('def')) showTip(e.target); });
document.addEventListener('focusout', (e) => { if (e.target.classList?.contains('def')) hideTip(); });
document.addEventListener('click', (e) => { // touch screens: tap a term to show it, tap anywhere else to hide
  const t = e.target.closest?.('.def');
  if (t) { e.stopPropagation(); tipFor === t ? hideTip() : showTip(t); } else if (tipFor) hideTip();
}, true);
addEventListener('scroll', () => { if (tipFor) hideTip(); }, { passive: true });
addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });

/* ------------------------------------------------------------ Simple / Engineer */
export const getMode = () => { try { return localStorage.getItem(KEY) === 'engineer' ? 'engineer' : 'simple'; } catch { return 'simple'; } };

const apply = (mode) => {
  $$('[data-simple]').forEach((el) => {
    if (el.dataset.eng === undefined) el.dataset.eng = el.innerHTML;
    el.innerHTML = mode === 'simple' ? el.dataset.simple : el.dataset.eng;
  });
  // prose that was not just rewritten already has its definitions: leave it alone
  $$(PROSE).forEach((el) => {
    const fresh = el.hasAttribute('data-simple') || el.closest('[data-simple]');
    if (fresh || !el.dataset.termed) { wrapTerms(el); el.dataset.termed = '1'; }
  });
  root.dataset.mode = mode;
};

export async function setMode(mode) {
  try { localStorage.setItem(KEY, mode); } catch {}
  // X-RAY keeps a copy of the old text and restores it on the way out, through an animated
  // transition: turn it off and wait until it has finished, then swap the text
  if (root.classList.contains('xray')) {
    document.getElementById('xray')?.click();
    for (let i = 0; i < 120 && root.classList.contains('xray'); i++) await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => setTimeout(r, 50));
  }
  hideTip();
  apply(mode);
  $$('.mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  dispatchEvent(new CustomEvent('elzer0:mode', { detail: mode }));
}

// the switch, in the header next to the other toggles
const bar = document.querySelector('.bar__end');
if (bar && document.querySelector('[data-simple]')) {
  const g = document.createElement('div');
  g.className = 'mode mono';
  g.setAttribute('role', 'group');
  g.setAttribute('aria-label', 'How to explain things');
  g.innerHTML = '<button type="button" data-mode="simple" title="Plain English">Simple</button><button type="button" data-mode="engineer" title="The technical details">Engineer</button>';
  bar.prepend(g);
  g.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.dataset.mode !== root.dataset.mode) setMode(b.dataset.mode); });
}

// apply the saved (or default) mode at once, before the headlines are split into letters
apply(getMode());
document.querySelectorAll('.mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === getMode())));
