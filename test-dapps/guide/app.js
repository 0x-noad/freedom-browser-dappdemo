// The guide page: the steps of steps.js with their links, the actions the
// launcher carries out (/_ctl/), a mark and a note per step. Answers go to
// the launcher, which keeps them on disk and writes report.md; served
// without it they stay in localStorage.
(function () {
  'use strict';
  const { SECTIONS } = window.guideSteps;
  const $ = (id) => document.getElementById(id);
  const port = location.port || '80';
  // The Surfaces dApp is another origin of the same server.
  $('surfaces-link').href = `http://surfaces.localhost:${port}/`;
  const steps = SECTIONS.flatMap((s) => s.steps);
  const LOCAL = 'guide-progress';
  let session = null; // the launcher's state, or null without it
  let progress = {};
  let current = SECTIONS[0].id;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  /** `code` and **bold**, nothing else. */
  const rich = (tag, text) => {
    const n = el(tag);
    for (const part of text.split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
      if (part.startsWith('`')) n.appendChild(el('code', null, part.slice(1, -1)));
      else if (part.startsWith('**')) n.appendChild(el('b', null, part.slice(2, -2)));
      else n.appendChild(document.createTextNode(part));
    }
    return n;
  };

  let toastTimer = null;
  function toast(text, bad) {
    const t = $('toast');
    t.textContent = text;
    t.className = bad ? 'bad' : '';
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => {
        t.hidden = true;
      },
      bad ? 7000 : 3000
    );
  }

  async function ctl(name, body) {
    const res = await fetch(`/_ctl/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Guide': '1' },
      body: JSON.stringify(body || {}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json.result;
  }

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        localStorage.setItem(LOCAL, JSON.stringify(progress));
      } catch {
        /* the launcher keeps them */
      }
      if (session)
        await ctl('progress', progress).catch((e) => toast(`Not saved: ${e.message}`, true));
    }, 250);
  }

  // -- links -----------------------------------------------------------------

  /** Where a link leads, or why it cannot. */
  function target(link) {
    if (link.dapp) return { href: `http://${link.dapp}.localhost:${port}/` };
    if (link.url) return { href: link.url };
    if (link.details)
      return { href: `freedom://dapps/${encodeURIComponent(`dev:${link.details}:${port}`)}` };
    if (link.rad) {
      const rid = session?.stacks?.radicle?.rid;
      return rid
        ? { href: rid }
        : { why: session?.stacks?.radicle?.reason || 'the launcher is not running' };
    }
    const stack = session?.stacks?.[link.swarm ? 'swarm' : 'ipfs'];
    if (!stack?.ok) return { why: stack?.reason || 'the launcher is not running' };
    if (link.swarm) return { href: `bzz://${stack.refs[link.swarm]}/` };
    return { href: link.ipfs === 'name' ? `ipns://${stack.name}/` : `ipfs://${stack.base}/` };
  }

  function linkNode(link) {
    const t = target(link);
    if (!t.href) {
      const n = el('button', null, link.label);
      n.disabled = true;
      n.title = t.why;
      return n;
    }
    // Freedom's own pages and dweb addresses are opened by the launcher, as
    // buttons: Freedom handles a click on such a link in a page by itself, and
    // the two together would open the tab twice.
    if (!t.href.startsWith('http') && session) {
      const b = el('button', 'open', link.label);
      b.title = t.href;
      b.onclick = () => ctl('open', { target: t.href }).catch((err) => toast(err.message, true));
      return b;
    }
    const a = el('a', 'open', link.label);
    a.href = t.href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = t.href;
    return a;
  }

  function actionNode(a) {
    const b = el('button', 'act', a.label);
    b.disabled = !session;
    b.onclick = async () => {
      b.disabled = true;
      try {
        await ctl(a.action, a.args);
        toast(`${a.label}: done`);
      } catch (e) {
        toast(`${a.label}: ${e.message}`, true);
      }
      b.disabled = false;
    };
    return b;
  }

  // -- steps -----------------------------------------------------------------

  const MARKS = [
    ['ok', 'Looks right'],
    ['problem', 'Problem'],
    ['skip', 'Skip'],
  ];

  function stepNode(step) {
    const p = progress[step.id] || {};
    const box = el('section', 'step');
    box.id = `step-${step.id}`;
    box.dataset.mark = p.mark || '';
    box.appendChild(el('h3', null, step.title));
    const stack = step.needs && session?.stacks?.[step.needs];
    if (step.needs && !stack?.ok)
      box.appendChild(
        el(
          'p',
          'unavailable',
          `Needs the local ${step.needs} network: ${stack?.reason || 'the launcher is not running'}.`
        )
      );
    if (step.open?.length || step.act?.length) {
      const row = el('div', 'row');
      row.append(...(step.open || []).map(linkNode), ...(step.act || []).map(actionNode));
      box.appendChild(row);
    }
    if (step.do?.length) {
      box.appendChild(el('h4', null, 'Do'));
      const ol = el('ol');
      ol.append(...step.do.map((t) => rich('li', t)));
      box.appendChild(ol);
    }
    box.appendChild(el('h4', null, 'See'));
    const ul = el('ul');
    ul.append(...step.see.map((t) => rich('li', t)));
    box.appendChild(ul);

    const marks = el('div', 'row marks');
    for (const [mark, label] of MARKS) {
      const b = el('button', null, label);
      b.dataset.mark = mark;
      b.setAttribute('aria-pressed', String(p.mark === mark));
      b.onclick = () => {
        const now = { ...progress[step.id] };
        now.mark = now.mark === mark ? undefined : mark;
        progress[step.id] = now;
        box.dataset.mark = now.mark || '';
        for (const x of marks.children)
          x.setAttribute('aria-pressed', String(x.dataset.mark === now.mark));
        save();
        renderSide();
      };
      marks.appendChild(b);
    }
    box.appendChild(marks);
    const note = el('textarea');
    note.placeholder = 'Notes';
    note.setAttribute('aria-label', `Notes on ${step.title}`);
    note.value = p.note || '';
    note.oninput = () => {
      progress[step.id] = { ...progress[step.id], note: note.value };
      save();
    };
    box.appendChild(note);
    return box;
  }

  function renderSection() {
    const section = SECTIONS.find((s) => s.id === current) || SECTIONS[0];
    $('section-title').textContent = section.title;
    $('section-intro').textContent = section.intro || '';
    $('section-intro').hidden = !section.intro;
    $('steps').replaceChildren(...section.steps.map(stepNode));
    const i = SECTIONS.indexOf(section);
    $('prev-section').disabled = i === 0;
    $('next-section').disabled = i === SECTIONS.length - 1;
  }

  function renderSide() {
    const done = steps.filter((s) => progress[s.id]?.mark).length;
    const bad = steps.filter((s) => progress[s.id]?.mark === 'problem').length;
    $('totals').textContent =
      `${done} of ${steps.length} steps${bad ? `, ${bad} with a problem` : ''}`;
    $('meter').style.width = `${(100 * done) / steps.length}%`;
    $('sections').replaceChildren(
      ...SECTIONS.map((s) => {
        const b = el('button');
        b.setAttribute('aria-current', String(s.id === current));
        b.appendChild(el('span', null, s.title));
        const marked = s.steps.filter((t) => progress[t.id]?.mark).length;
        const problems = s.steps.some((t) => progress[t.id]?.mark === 'problem');
        b.appendChild(el('span', problems ? 'count bad' : 'count', `${marked}/${s.steps.length}`));
        b.onclick = () => go(s.id);
        return b;
      })
    );
  }

  function go(sectionId, stepId) {
    current = sectionId;
    history.replaceState(null, '', `#${stepId || sectionId}`);
    renderSection();
    renderSide();
    if (stepId) document.getElementById(`step-${stepId}`)?.scrollIntoView({ block: 'start' });
    else window.scrollTo(0, 0);
  }

  function readHash() {
    const id = location.hash.slice(1);
    const section = SECTIONS.find((s) => s.id === id || s.steps.some((t) => t.id === id));
    if (section) go(section.id, section.id === id ? null : id);
    else go(current);
  }

  function reportText() {
    const of = (s) => progress[s.id] || {};
    const list = (title, items) =>
      items.length
        ? `## ${title}\n\n${items.map((s) => `- ${s.title} (${s.id})${of(s).note ? `: ${of(s).note.trim()}` : ''}`).join('\n')}\n\n`
        : '';
    return `# Manual test report\n\n${$('totals').textContent}\n\n${list(
      'Problems',
      steps.filter((s) => of(s).mark === 'problem')
    )}${list(
      'Notes',
      steps.filter((s) => of(s).mark !== 'problem' && (of(s).note || '').trim())
    )}${list(
      'Skipped',
      steps.filter((s) => of(s).mark === 'skip' && !(of(s).note || '').trim())
    )}`;
  }

  function wire() {
    const step = (by) => go(SECTIONS[SECTIONS.findIndex((s) => s.id === current) + by].id);
    $('prev-section').onclick = () => step(-1);
    $('next-section').onclick = () => step(1);
    $('next').onclick = () => {
      const open = steps.find((s) => !progress[s.id]?.mark);
      if (!open) return toast('Every step has a mark');
      go(SECTIONS.find((s) => s.steps.includes(open)).id, open.id);
    };
    $('copy-report').onclick = () =>
      navigator.clipboard.writeText(reportText()).then(
        () => toast('Report copied'),
        (e) => toast(e.message, true)
      );
    const dapp = window.dapp;
    if (dapp) {
      $('save-report').hidden = false;
      $('save-report').onclick = async () => {
        try {
          const grant = await dapp.getCapabilities();
          if (!grant.capabilities.some((c) => c.id === 'files:own'))
            await dapp.requestCapabilities({ capabilities: [{ id: 'files:own' }] });
          await dapp.files.write({
            name: 'test-report.md',
            data: reportText(),
            type: 'text/markdown',
            visibility: 'private',
          });
          toast('Saved as test-report.md in freedom://files');
        } catch (e) {
          toast(`${e.code || ''} ${e.data?.reason || e.message}`, true);
        }
      };
    }
    window.addEventListener('hashchange', readHash);
  }

  function renderSession() {
    $('alone').hidden = Boolean(session);
    $('report-line').textContent = session ? `Your notes are written to ${session.reportFile}` : '';
    const names =
      session?.fixtures ||
      [...new Set(steps.flatMap((s) => (s.open || []).map((l) => l.dapp)).filter(Boolean))].sort();
    $('dapps').replaceChildren(
      ...names
        .filter((n) => n !== 'guide')
        .map((n) => {
          const li = el('li');
          const a = linkNode({ label: n, dapp: n });
          a.className = '';
          li.appendChild(a);
          return li;
        })
    );
    $('stacks').replaceChildren(
      ...Object.entries(session?.stacks || {}).map(([n, s]) =>
        el('li', null, s.ok ? `${n}: ready` : `${n}: ${s.reason}`)
      )
    );
  }

  async function load() {
    try {
      const res = await fetch('/_ctl/state', { cache: 'no-store' });
      if (res.ok) {
        session = await res.json();
        progress = await (await fetch('/_ctl/progress', { cache: 'no-store' })).json();
      }
    } catch {
      /* served without the launcher */
    }
    if (!session) {
      try {
        progress = JSON.parse(localStorage.getItem(LOCAL) || '{}');
      } catch {
        progress = {};
      }
    }
    renderSession();
    wire();
    readHash();
  }

  load();
})();
