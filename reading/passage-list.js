/* Lists the passages named in data/index.json. See data/HOW-TO-ADD.txt */
(() => {
  'use strict';
  const list = document.getElementById('passage-list'), status = document.getElementById('passage-status');
  const auth = window.EnglishFlowAuth;
  let passages = null;

  async function getJson(file) {
    const r = await fetch('data/' + file, { cache: 'no-cache' });
    if (!r.ok) throw Error('file not found');
    return r.json();
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function best(user, id) {
    try { return JSON.parse(localStorage.getItem(`ef-passage-${user}-${id}`))?.best; } catch { return undefined; }
  }
  async function refresh() {
    try {
      const user = (await auth?.getSession())?.user?.id;
      if (!user) return;
      const bad = [];
      passages ??= (await Promise.all((await getJson('index.json')).map(async id => {
        try { return { id, ...(await getJson(id + '.json')) }; }
        catch (e) { bad.push(`${id}.json: ${e.message}`); return null; }
      }))).filter(Boolean);
      list.replaceChildren(...passages.map(p => {
        const total = p.groups.reduce((n, g) => n + g.questions.length, 0), score = best(user, p.id);
        const a = el('a', 'r-tile'), icon = el('span', 'r-icon', '📄'), copy = el('div'), arrow = el('span', 'r-arrow', '→');
        a.href = p.id + '.html';
        icon.setAttribute('aria-hidden', 'true');
        arrow.setAttribute('aria-hidden', 'true');
        copy.append(el('h2', '', p.title), el('p', '', `${total} questions · ${p.minutes || 20} minutes` + (score === undefined ? '' : ` · Best score ${score}/${total}`)));
        a.append(icon, copy, arrow);
        return a;
      }));
      status.textContent = bad.length ? 'Some passages could not be opened: ' + bad.join(', ') : '';
    } catch (e) {
      status.textContent = 'Passages could not be loaded. Please refresh the page.';
      console.error(e);
    }
  }
  auth?.onAuthChange?.(() => setTimeout(refresh, 0));
  window.addEventListener('pageshow', refresh);
})();
