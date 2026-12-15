// Documentation page: command tables from commands.js, search, and the "on this page" outline.
import { COMMANDS, GROUP_ORDER, GROUP_FILES } from './commands.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---- supported commands, one table per group */
{
  const bigO = (s) => (s.match(/O\([^)]*\)/) || [''])[0];
  $('#cmdCount').textContent = COMMANDS.length;
  $('#cmdTables').innerHTML = GROUP_ORDER.filter((g) => COMMANDS.some((c) => c.group === g)).map((g) => {
    const id = 'cmd-' + g.toLowerCase().replace(/[^a-z]+/g, '-');
    const rows = COMMANDS.filter((c) => c.group === g).map((c) =>
      `<tr><td>${c.name}</td><td>${esc(c.syntax)}</td><td>${esc(bigO(c.complexity))}</td></tr>`).join('');
    return `<h3 id="${id}">${g} <a class="doc__src" href="${GROUP_FILES[g]}">${GROUP_FILES[g].split('/').pop()} ↗</a></h3>
      <div class="doc__table"><table class="mono"><thead><tr><th>Command</th><th>Syntax</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }).join('');
}

/* ---- heading anchors */
$$('.doc h2, .doc h3').forEach((h) => {
  const id = h.id || h.closest('.doc').id;
  if (!h.id && h.tagName === 'H3') return;
  const a = document.createElement('a');
  a.className = 'doc__anchor'; a.href = '#' + id; a.setAttribute('aria-label', `Link to ${h.textContent.trim()}`); a.textContent = '#';
  h.append(a);
});

/* ---- on this page: the h3s of the section in view; left nav: the section in view */
{
  const otp = $('#docOtp');
  const tocLinks = $$('#docToc a');
  let current = null;
  const setSection = (sec) => {
    if (sec === current) return;
    current = sec;
    tocLinks.forEach((a) => a.setAttribute('aria-current', String(a.getAttribute('href') === '#' + sec.id)));
    const hs = $$('h3[id]', sec);
    const title = $('h1, h2', sec).firstChild.textContent.trim();
    otp.innerHTML = `<a href="#${sec.id}" class="is-top">${esc(title)}</a>` + hs.map((h) => `<a href="#${h.id}">${esc(h.firstChild.textContent.trim())}</a>`).join('');
    if (!reduced) otp.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
  };
  const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) setSection(e.target); }),
    { rootMargin: '-20% 0px -70% 0px' });
  $$('.doc').forEach((s) => io.observe(s));
  setSection((location.hash && $(location.hash)?.closest('.doc')) || $('.doc'));
  // highlight the h3 in view
  const hio = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    $$('a', otp).forEach((a) => a.classList.toggle('is-on', a.getAttribute('href') === '#' + e.target.id));
  }), { rootMargin: '-15% 0px -75% 0px' });
  $$('.doc h3[id]').forEach((h) => hio.observe(h));
  const mq = matchMedia('(max-width: 1080px)');
  const wrap = $('.docs__toc-wrap');
  const sync = () => { wrap.open = !mq.matches; };
  sync(); mq.addEventListener('change', sync);
  tocLinks.forEach((a) => a.addEventListener('click', () => { if (mq.matches) wrap.open = false; }));
}

/* ---- search: headings and paragraphs, results link to the nearest heading */
{
  const input = $('#docSearch'), out = $('#docResults');
  const index = [];
  $$('.doc').forEach((sec) => {
    let anchor = sec.id, title = $('h1, h2', sec).firstChild.textContent.trim();
    [...sec.querySelectorAll('h1, h2, h3, p, li, td')].forEach((el) => {
      if (/^H[123]$/.test(el.tagName)) { if (el.id) anchor = el.id; title = el.firstChild.textContent.trim(); }
      const text = el.textContent.replace(/\s+/g, ' ').trim();
      if (text) index.push({ anchor, title, text, section: $('h1, h2', sec).firstChild.textContent.trim() });
    });
  });
  const render = () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) { out.hidden = true; out.replaceChildren(); return; }
    const words = q.split(/\s+/);
    const seen = new Set(), hits = [];
    for (const e of index) {
      if (!words.every((w) => e.text.toLowerCase().includes(w)) || seen.has(e.anchor)) continue;
      seen.add(e.anchor); hits.push(e);
      if (hits.length >= 8) break;
    }
    out.hidden = false;
    out.innerHTML = hits.length ? hits.map((h) => {
      const i = h.text.toLowerCase().indexOf(words[0]);
      const snip = (i > 30 ? '…' : '') + h.text.slice(Math.max(0, i - 30), i + 60) + (i + 60 < h.text.length ? '…' : '');
      return `<li><a href="#${h.anchor}"><span>${esc(h.section)} › ${esc(h.title)}</span><small>${esc(snip)}</small></a></li>`;
    }).join('') : '<li class="none">No matches</li>';
  };
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const a = $('a', out); if (a) { a.click(); input.blur(); } }
    if (e.key === 'Escape') { input.value = ''; render(); }
    if (e.key === 'ArrowDown') { const a = $('a', out); if (a) { e.preventDefault(); a.focus(); } }
  });
  out.addEventListener('keydown', (e) => {
    const links = $$('a', out), i = links.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' && i < links.length - 1) { e.preventDefault(); links[i + 1].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? links[i - 1] : input).focus(); }
  });
  out.addEventListener('click', (e) => { if (e.target.closest('a')) { input.value = ''; render(); } });
  addEventListener('keydown', (e) => {
    if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')) { e.preventDefault(); input.focus(); }
  });
}

/* ---- copy buttons on code blocks */
$$('pre.code').forEach((pre) => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'icon-btn code__copy mono'; b.textContent = 'copy';
  b.setAttribute('aria-label', 'Copy this code');
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('code', pre).textContent); b.textContent = 'copied'; b.classList.add('done'); }
    catch { b.textContent = 'failed'; }
    setTimeout(() => { b.textContent = 'copy'; b.classList.remove('done'); }, 1300);
  });
  pre.append(b);
});
