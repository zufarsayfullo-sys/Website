/* Shows one reading passage. ocean-life.html reads data/ocean-life.json. See data/HOW-TO-ADD.txt */
(() => {
  'use strict';
  const auth = window.EnglishFlowAuth, root = document.getElementById('passage');
  const id = location.pathname.split('/').pop().replace(/\.html$/, '');
  let data = null, user = null, state = null, seconds = 0, timer = null, pendingMark = null;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function button(text, cls, fn) {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  const $ = sel => root.querySelector(sel);
  const questions = () => data.groups.flatMap(g => g.questions);
  const accepted = q => [].concat(q.answer);
  const clean = s => String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '');
  const isRight = q => accepted(q).some(a => clean(a) === clean(state.answers[q.number]));

  /* Answers are kept in this browser, separately for each account. */
  const key = () => `ef-passage-${user}-${id}`;
  function save() { try { localStorage.setItem(key(), JSON.stringify(state)); } catch {} }
  function load() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(key())); } catch {}
    return { answers: {}, checked: false, ...saved };
  }

  async function getData() {
    const r = await fetch(`data/${id}.json`, { cache: 'no-cache' });
    if (!r.ok) throw Error(`data/${id}.json not found`);
    const j = await r.json(), text = j.paragraphs.map(p => p.text).join('\n');
    /* Mistakes in a new JSON file are written to the console for whoever adds it. */
    for (const g of j.groups) for (const q of g.questions) {
      const options = q.options || g.options;
      if (g.type !== 'text' && !options?.includes(q.answer)) console.warn(`Question ${q.number}: the answer does not match any option`);
      if (q.evidence && !text.includes(q.evidence)) console.warn(`Question ${q.number}: the evidence is not in the passage`);
    }
    return j;
  }

  function answer(q, value) {
    state.answers[q.number] = value;
    save();
    updateNav();
  }
  function radio(q, option) {
    const i = el('input');
    i.type = 'radio';
    i.name = 'q' + q.number;
    i.value = option;
    i.checked = state.answers[q.number] === option;
    i.disabled = state.checked;
    i.onchange = () => answer(q, option);
    return i;
  }

  /* Result line under a question, shown after checking. */
  function feedback(q) {
    const right = isRight(q), box = el('div', 'p-feedback ' + (right ? 'right' : 'wrong'));
    box.append(el('strong', '', right ? '✓ Correct' : '✗ Answer: ' + accepted(q)[0]));
    if (q.explanation || q.evidence) {
      const note = el('p', '', q.explanation || 'See the highlighted part of the passage.');
      note.hidden = true;
      const b = button('Explain', 'p-explain', () => {
        note.hidden = !note.hidden;
        b.setAttribute('aria-expanded', String(!note.hidden));
        highlight(note.hidden ? null : q);
      });
      b.setAttribute('aria-expanded', 'false');
      b.setAttribute('aria-label', 'Explain question ' + q.number);
      box.append(b, note);
    }
    return box;
  }

  function matchingGroup(g) {
    const wrap = el('div', 'p-table'), table = el('table'), head = el('tr');
    const first = el('th', '', 'Information');
    first.scope = 'col';
    head.append(first, ...g.options.map(o => { const th = el('th', '', o); th.scope = 'col'; return th; }));
    const thead = el('thead'), body = el('tbody');
    thead.append(head);
    for (const q of g.questions) {
      const row = el('tr'), name = el('th');
      row.id = 'q' + q.number;
      row.tabIndex = -1;
      name.scope = 'row';
      name.append(el('b', 'p-num', q.number), ' ' + q.question);
      row.append(name);
      for (const o of g.options) {
        const td = el('td'), label = el('label'), i = radio(q, o);
        i.setAttribute('aria-label', `Question ${q.number}, ${o}`);
        label.dataset.option = o;
        label.append(i);
        td.append(label);
        row.append(td);
      }
      body.append(row);
      if (state.checked) {
        const r = el('tr', 'p-feedback-row'), td = el('td');
        td.colSpan = g.options.length + 1;
        td.append(feedback(q));
        r.append(td);
        body.append(r);
      }
    }
    table.append(thead, body);
    wrap.append(table);
    return wrap;
  }
  function textQuestion(q) {
    const box = el('div', 'p-question'), label = el('label'), i = el('input', 'p-input');
    box.id = 'q' + q.number;
    box.tabIndex = -1;
    i.type = 'text';
    i.autocomplete = 'off';
    i.spellcheck = false;
    i.maxLength = 80;
    i.value = state.answers[q.number] || '';
    i.disabled = state.checked;
    i.oninput = () => answer(q, i.value);
    label.append(el('b', 'p-num', q.number), ' ' + q.question, i);
    box.append(label);
    return box;
  }
  function choiceQuestion(g, q) {
    const box = el('fieldset', 'p-question'), legend = el('legend');
    box.id = 'q' + q.number;
    box.tabIndex = -1;
    legend.append(el('b', 'p-num', q.number), ' ' + q.question);
    box.append(legend);
    for (const o of q.options || g.options) {
      const label = el('label', 'p-option');
      label.append(radio(q, o), ' ' + o);
      box.append(label);
    }
    return box;
  }

  function highlight(q) {
    pendingMark = null;
    const texts = root.querySelectorAll('.p-text');
    data.paragraphs.forEach((p, i) => {
      const at = q?.evidence ? p.text.indexOf(q.evidence) : -1;
      if (at < 0) { texts[i].textContent = p.text; return; }
      const mark = el('mark', '', q.evidence);
      texts[i].replaceChildren(p.text.slice(0, at), mark, p.text.slice(at + q.evidence.length));
      /* On a phone the passage is behind a tab, so scroll there when it is opened. */
      if (mark.offsetParent) mark.scrollIntoView({ block: 'center' });
      else pendingMark = mark;
    });
  }

  function showTab(name) {
    $('.p-split').dataset.tab = name;
    root.querySelectorAll('.p-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === name)));
    if (name === 'text' && pendingMark) { pendingMark.scrollIntoView({ block: 'center' }); pendingMark = null; }
  }

  function updateNav() {
    for (const q of questions()) {
      const b = $(`.p-nav [data-q="${q.number}"]`), done = !!clean(state.answers[q.number]);
      b.className = state.checked ? (isRight(q) ? 'right' : 'wrong') : done ? 'done' : '';
      b.setAttribute('aria-label', `Question ${q.number}, ` + (state.checked ? (isRight(q) ? 'correct' : 'wrong') : done ? 'answered' : 'not answered'));
    }
  }

  function showTime() {
    const t = $('.p-time');
    t.textContent = seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Time is up';
    t.classList.toggle('low', seconds <= 120);
    $('.p-timer').textContent = timer ? 'Pause' : 'Start timer';
    $('.p-timer').hidden = !seconds || state.checked;
  }
  function stopTimer() { clearInterval(timer); timer = null; }
  function toggleTimer() {
    if (timer) stopTimer();
    else {
      /* Uses the clock, because browsers slow down timers in hidden tabs. */
      const end = Date.now() + seconds * 1000;
      timer = setInterval(() => {
        seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
        if (!seconds) stopTimer();
        showTime();
      }, 500);
    }
    showTime();
  }
  function resetTime() { stopTimer(); seconds = (data.minutes || 20) * 60; }

  function goTo(q) {
    showTab('questions');
    const n = document.getElementById('q' + q.number);
    n.scrollIntoView({ block: 'center' });
    (n.querySelector('input:checked:enabled') || n.querySelector('input:enabled') || n).focus({ preventScroll: true });
  }

  /* Window shown when some questions are still empty. */
  function askUnanswered(left) {
    const d = el('dialog', 'p-dialog'), floe = el('img'), title = el('h2', '', left.length === 1 ? '1 question is not answered' : `${left.length} questions are not answered`);
    const numbers = el('div', 'p-left'), actions = el('div', 'p-actions');
    const close = then => { d.close(); then?.(); };
    title.id = 'p-dialog-title';
    d.setAttribute('aria-labelledby', title.id);
    floe.src = '/assets/floe/floe-study.png';
    floe.alt = '';
    for (const q of left) {
      const b = button(q.number, '', () => close(() => goTo(q)));
      b.setAttribute('aria-label', 'Go to question ' + q.number);
      numbers.append(b);
    }
    const back = button('Keep working', 'r-button', () => close(() => goTo(left[0])));
    back.autofocus = true;
    actions.append(back, button('Check anyway', 'r-button r-secondary', () => close(finish)));
    d.append(floe, title, el('p', '', 'Choose a number to go to that question. Empty questions count as wrong.'), numbers, actions);
    d.onclick = e => { if (e.target === d) d.close(); };
    d.onclose = () => d.remove();
    root.append(d);
    d.showModal();
  }

  function check() {
    const left = questions().filter(q => !clean(state.answers[q.number]));
    if (left.length) askUnanswered(left);
    else finish();
  }
  function finish() {
    stopTimer();
    state.checked = true;
    state.best = Math.max(state.best ?? 0, questions().filter(isRight).length);
    save();
    render();
    showTab('questions');
    $('.p-score').scrollIntoView({ block: 'center' });
    $('.p-score').focus({ preventScroll: true });
  }
  function retry() {
    state = { answers: {}, checked: false, best: state.best };
    save();
    resetTime();
    render();
    scrollTo(0, 0);
  }

  function render() {
    pendingMark = null;
    const all = questions(), bar = el('div', 'p-bar'), back = el('a', '', '← Passages');
    back.href = './';
    const clock = el('div', 'p-clock');
    clock.append(el('span', 'p-time'), button('Start timer', 'r-button r-secondary p-timer', toggleTimer));
    bar.append(back, clock);

    const tabs = el('div', 'p-tabs');
    for (const [name, text] of [['text', 'Passage'], ['questions', 'Questions']]) {
      const b = button(text, '', () => showTab(name));
      b.dataset.tab = name;
      tabs.append(b);
    }

    const split = el('div', 'p-split'), text = el('article', 'p-pane p-passage'), qs = el('section', 'p-pane p-questions');
    text.tabIndex = 0;
    text.setAttribute('aria-label', 'Passage');
    qs.setAttribute('aria-label', 'Questions');
    text.append(el('h1', '', data.title));
    if (data.intro) text.append(el('p', 'p-intro', data.intro));
    for (const p of data.paragraphs) {
      const row = el('div', 'p-para');
      if (p.label) row.append(el('b', 'p-letter', p.label));
      row.append(el('p', 'p-text', p.text));
      text.append(row);
    }

    if (state.checked) {
      const score = el('div', 'p-score'), n = all.filter(isRight).length;
      score.tabIndex = -1;
      score.append(el('strong', '', `Your score: ${n}/${all.length}`), el('span', '', `Best: ${state.best}/${all.length}`), button('Try again', 'r-button r-secondary', retry));
      qs.append(score);
    }
    for (const g of data.groups) {
      const first = g.questions[0].number, last = g.questions.at(-1).number, box = el('section', 'p-group');
      box.append(el('h2', '', first === last ? `Question ${first}` : `Questions ${first}–${last}`), el('p', 'p-instructions', g.instructions));
      if (g.type === 'matching') box.append(matchingGroup(g));
      else for (const q of g.questions) {
        const n = g.type === 'text' ? textQuestion(q) : choiceQuestion(g, q);
        if (state.checked) n.append(feedback(q));
        box.append(n);
      }
      qs.append(box);
    }
    if (!state.checked) qs.append(button('Check answers', 'r-button p-check', check));
    split.append(text, qs);

    const nav = el('nav', 'p-nav');
    nav.setAttribute('aria-label', 'Question numbers');
    for (const q of all) {
      const b = button(q.number, '', () => goTo(q));
      b.dataset.q = q.number;
      nav.append(b);
    }
    root.replaceChildren(bar, tabs, split, nav);
    showTab('text');
    updateNav();
    showTime();
  }

  async function refresh() {
    try {
      const u = (await auth?.getSession())?.user?.id || null;
      if (u === user) return;
      user = u;
      $('.p-dialog')?.close();
      stopTimer();
      if (!u) return;
      data ??= await getData();
      if (u !== user) return;
      document.title = data.title + ' | EnglishFlow Reading';
      state = load();
      resetTime();
      render();
    } catch (e) {
      user = null;
      root.replaceChildren(el('p', '', 'This passage could not be loaded. Please refresh the page.'));
      console.error(e);
    }
  }
  auth?.onAuthChange?.(() => setTimeout(refresh, 0));
  window.addEventListener('pageshow', refresh);
})();
