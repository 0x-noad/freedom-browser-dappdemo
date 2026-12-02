// Surfaces: runs the buttons of buttons.js. Every button acts on this dApp
// itself and what it raises shows in the pane of this tab; the page never
// goes to another address. What it cannot do itself (swap its own manifest,
// lock, restart Freedom, remove its record, put Freedom Agent in control) it
// asks of the launcher, /_ctl/ on this origin (_tools/guide/control.js).
//
// A step that swaps the manifest reloads this page in place, and one that
// restarts Freedom brings it back here; what is left of the button's steps is
// kept in localStorage and taken up when the page has loaded again. So is the
// log, which says what the dApp was told.
(function () {
  'use strict';
  const { LABEL, SECTIONS, CALLS, NO_BUTTON, buttons } = window.surfacesPage;
  const $ = (id) => document.getElementById(id);
  const dapp = window.dapp;
  const NEXT = 'surfaces.next';
  const LOG = 'surfaces.log';
  const FRESH = 'surfaces.fresh';
  const LOG_MAX = 80;
  /** How long a step kept across a reload, or a restart of Freedom, stays good. */
  const RELOAD_MS = 60 * 1000;
  const RESTART_MS = 10 * 60 * 1000;
  /** Refusals Freedom remembers for the document: a Decline, a Reject, a dismissed unlock. */
  const REMEMBERED = [4001, 4100, 4300];

  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* a private window: the log lasts as long as the document */
      }
    },
  };
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // -- the log -----------------------------------------------------------------

  let lines = store.get(LOG, []);
  // A call the last document left waiting was ended by the reload.
  for (const l of lines)
    if (l.open) {
      l.open = false;
      l.cls = 'wait';
      l.text = l.text.replace(/waiting for an answer$/, 'left unanswered when the page reloaded');
    }
  function paintLog() {
    $('log').replaceChildren(
      ...lines.map((l) => el('p', l.cls || '', `${new Date(l.at).toLocaleTimeString()}  ${l.text}`))
    );
    store.set(LOG, lines);
  }
  /** Adds a line, newest first; the answer is a function that rewrites it. */
  function line(text, cls, open = false) {
    const l = { at: Date.now(), text, cls: cls || '', open };
    lines = [l, ...lines].slice(0, LOG_MAX);
    paintLog();
    return (next, nextCls) => {
      Object.assign(l, { at: Date.now(), text: next, cls: nextCls || '', open: false });
      // An answer is the news: it goes to the top, above what came meanwhile.
      lines = [l, ...lines.filter((x) => x !== l)];
      paintLog();
    };
  }
  const show = (v) => {
    if (v === undefined || v === null) return 'done';
    if (typeof v === 'string') return v;
    const s = JSON.stringify(v, (k, x) => (x instanceof Uint8Array ? `${x.length} bytes` : x));
    return s.length > 240 ? `${s.slice(0, 240)}…` : s;
  };
  const error = (e) =>
    `rejected ${e && e.code !== undefined ? e.code : ''} ${(e && e.data && e.data.reason) || ''} ${(e && e.message) || e}`
      .replace(/\s+/g, ' ')
      .trim();

  // -- the launcher --------------------------------------------------------------

  let launcher = null; // its state, or null without it
  async function ctl(name, body) {
    const res = await fetch(`/_ctl/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Guide': '1' },
      body: JSON.stringify({ label: LABEL, ...(body || {}) }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `the launcher answered HTTP ${res.status}`);
    return json.result;
  }
  const detailsUrl = () =>
    `freedom://dapps/${encodeURIComponent(`dev:${LABEL}:${location.port || '80'}`)}`;

  let factsTimer = null;
  let facts = null; // what the launcher last said of this dApp
  async function refreshFacts() {
    clearTimeout(factsTimer);
    if (!launcher) return;
    try {
      const f = await ctl('facts');
      facts = f;
      const id = f.identity;
      $('now').textContent = [
        f.added
          ? `added, version ${f.version}, ${f.signed ? 'signed' : 'not signed'}`
          : 'not added',
        f.added ? `${f.held.length} permissions` : null,
        f.paused ? 'paused' : null,
        f.pending ? `notice waiting: ${f.pending}` : null,
        f.agentHolds ? 'Agent in control' : null,
        f.providerDown ? 'provider stand-in on' : null,
        f.allowance !== null && f.allowance < 1024 * 1024 ? `allowance ${f.allowance} bytes` : null,
        `manifest served: ${f.manifest === 'base' ? 'its own' : f.manifest}`,
        !id.exists
          ? f.identitySetAside
            ? 'identity set aside'
            : 'no identity'
          : id.sealed
            ? 'identity sealed (not unlocked yet)'
            : id.locked
              ? 'identity locked'
              : 'identity unlocked',
      ]
        .filter(Boolean)
        .join(' · ');
    } catch (e) {
      $('now').textContent = `The launcher did not answer: ${e.message}`;
    }
    factsTimer = setTimeout(refreshFacts, 4000);
  }

  // -- running a button ------------------------------------------------------------

  const byId = new Map(buttons().map((b) => [b.id, b]));
  const nodes = new Map();
  let running = null;
  const rid = () =>
    fetch('/_common/fixture-rid.json')
      .then((r) => r.json())
      .then((j) => j.rid);
  const env = {
    dapp,
    get swarm() {
      return window.swarm;
    },
    get radicle() {
      return window.radicle;
    },
    rid,
    line,
    error,
  };

  /** Keeps what is left of a button for the document that comes next. */
  const keep = (button, index, ms) =>
    store.set(NEXT, { id: button.id, index, until: Date.now() + ms });

  /** One call of CALLS; resolves true when it was refused in a way the document remembers. */
  async function call(button, name, as) {
    const who = as ? `${button.label} (${as})` : button.label;
    const answer = line(`${who}: waiting for an answer`, 'wait', true);
    try {
      answer(`${who}: resolved, ${show(await CALLS[name](env))}`, 'pass');
      return false;
    } catch (e) {
      answer(`${who}: ${error(e)}`, 'fail');
      return REMEMBERED.includes(e && e.code);
    }
  }

  async function run(button, from = 0) {
    if (running) {
      // Another button still waits for its answer in this document; a new
      // document ends that wait and whatever sheet it left.
      if (button.gesture) {
        store.set(NEXT, null);
        line(
          `${button.label}: “${running.label}” was still waiting. The page reloads; press it again.`,
          'wait'
        );
      } else keep(button, 0, RELOAD_MS);
      location.reload();
      return;
    }
    running = button;
    nodes.get(button.id)?.classList.add('busy');
    const background = [];
    let refused = false;
    let leaving = false;
    try {
      for (let i = from; i < button.steps.length; i++) {
        const s = button.steps[i];
        if (s.ready) {
          const r = await ctl('ready', { want: s.ready });
          if (r.did.length) line(`${button.label}: prepared (${r.did.join('; ')})`, 'wait');
        } else if (s.manifest) {
          line(`${button.label}: waiting… its manifest is swapped and the page reloads`, 'wait');
          const now = await ctl('manifest', { name: s.manifest });
          line(
            `${button.label}: serving “${now === 'base' ? 'its own manifest' : now}”, reloading`,
            'wait'
          );
          keep(button, i + 1, RELOAD_MS);
          leaving = true;
          location.reload();
          return;
        } else if ('restart' in s) {
          line(`${button.label}: waiting… Freedom restarts and comes back on this page`, 'wait');
          keep(button, i + 1, RESTART_MS);
          leaving = true;
          // Freedom quits before an answer can come; an error is one of the launcher's.
          await ctl('restart-here', { identity: s.restart }).catch((e) => {
            store.set(NEXT, null);
            leaving = false;
            throw e;
          });
          return;
        } else if (s.open) {
          await ctl('open', { target: s.open === 'details' ? detailsUrl() : s.open });
          line(`${button.label}: opened in a new tab`, 'pass');
        } else if (s.ctl) {
          const r = await ctl(s.ctl, s.args);
          if (s.tell) line(`${button.label}: ${show(r)}`, 'pass');
        } else if (s.wait) await sleep(s.wait);
        else if (s.say) line(s.say, 'wait');
        else if (s.call) {
          if (!dapp) throw new Error('window.dapp is absent: turn the development realm on');
          if (
            facts?.identity?.locked &&
            !button.steps.some((x) => x.ctl === 'lock' || 'restart' in x)
          )
            line(
              `${button.label}: the identity is locked, so the unlock prompt may come first`,
              'wait'
            );
          const p = call(button, s.call, s.as);
          if (s.background) background.push(p);
          else refused = (await p) || refused;
        }
      }
      if (!button.steps.some((s) => s.call || s.open || s.tell || s.say))
        line(`${button.label}: done. ${button.see}`, 'pass');
      for (const p of background) refused = (await p) || refused;
    } catch (e) {
      line(`${button.label}: ${e.message}`, 'fail');
    } finally {
      if (!leaving) {
        running = null;
        nodes.get(button.id)?.classList.remove('busy');
        refreshFacts();
      }
    }
    if (refused && $('fresh').checked) {
      line('Reloading, so the next press asks again.', 'wait');
      await sleep(500);
      location.reload();
    }
  }

  // -- the page -------------------------------------------------------------------

  function paint() {
    const sections = $('sections');
    for (const section of SECTIONS) {
      const h = el('h2', null, section.title);
      h.id = section.id;
      sections.appendChild(h);
      if (section.intro) sections.appendChild(el('p', 'muted', section.intro));
      const list = el('ul', 'rows');
      for (const b of section.buttons) {
        const li = el('li');
        const button = el('button', null, b.label);
        button.id = b.id;
        const see = el('span', 'see');
        if (b.needs) see.appendChild(el('span', 'tag', `needs the local ${b.needs}`));
        if (b.disabled) {
          button.disabled = true;
          see.appendChild(document.createTextNode(`Cannot be shown: ${b.disabled}`));
        } else {
          see.appendChild(document.createTextNode(b.see));
          button.onclick = () => run(b);
        }
        nodes.set(b.id, button);
        li.append(button, see);
        list.appendChild(li);
      }
      sections.appendChild(list);
      const a = el('a', null, section.title);
      a.href = `#${section.id}`;
      $('nav').appendChild(a);
    }
    for (const n of NO_BUTTON) {
      const li = el('li');
      li.append(el('b', null, `${n.what}. `), document.createTextNode(n.why));
      $('no-button').appendChild(li);
    }
  }

  function alone(text) {
    $('alone').textContent = text;
    $('alone').hidden = false;
    for (const [id, node] of nodes) {
      // Without the launcher only a button that is one call of the dApp's works.
      const steps = byId.get(id).steps || [];
      if (steps.some((s) => !s.call && !s.say && !s.wait)) node.disabled = true;
    }
  }

  async function start() {
    paint();
    paintLog();
    $('fresh').checked = store.get(FRESH, true);
    $('fresh').onchange = () => store.set(FRESH, $('fresh').checked);
    $('clear').onclick = () => {
      lines = [];
      paintLog();
    };
    if (dapp) {
      const heldNow = (g) => `holds ${g.capabilities.map((c) => c.id).join(', ') || 'nothing'}`;
      dapp.on('capabilitiesChanged', (g) => {
        line(`event capabilitiesChanged: ${heldNow(g)}${g.enabled ? '' : ' (paused)'}`);
        refreshFacts();
      });
      dapp.on('identityChanged', (s) => {
        line(`event identityChanged: ${JSON.stringify(s)}`);
        refreshFacts();
      });
      dapp.on('updatePending', (u) => {
        line(`event updatePending: ${JSON.stringify(u)}`);
        refreshFacts();
      });
      dapp.on('providersChanged', () => line('event providersChanged'));
    }
    const next = store.get(NEXT, null);
    store.set(NEXT, null);
    try {
      const res = await fetch('/_ctl/state');
      const state = res.ok ? await res.json() : null;
      if (!state || !state.port) throw new Error('no launcher');
      launcher = state;
      await ctl('facts');
    } catch {
      launcher = null;
      $('now').textContent = dapp ? 'window.dapp present.' : 'window.dapp is absent.';
      alone(
        'The launcher is not behind this page, or it is one started before this page existed: run `npm run guide:dapps -- --surfaces` (stop the old one first). Until then only the buttons that are one call of the dApp’s own work.'
      );
      return;
    }
    if (!dapp)
      $('alone').textContent =
        'window.dapp is absent: turn the development realm on (Settings in the dApps pane) and reload.';
    $('alone').hidden = Boolean(dapp);
    await refreshFacts();
    document.addEventListener('visibilitychange', () => !document.hidden && refreshFacts());
    const button = next && Date.now() < next.until && byId.get(next.id);
    if (button) run(button, next.index);
  }

  start();
})();
