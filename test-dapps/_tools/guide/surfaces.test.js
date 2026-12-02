// The page of all surfaces (guide/surfaces.html) cannot fall behind: every
// screen of the guide's inventory has a line or a stated reason for having
// none, every state of the banner's table has its line, every button a line
// names exists in its fixture, every action exists in the launcher. The page
// and the fixtures' `#run=` are also run here against a stand-in DOM, since
// nothing else exercises them without the app.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { SECTIONS: GUIDE, UI_INVENTORY } = require('../../guide/steps.js');
const surfaces = require('../../guide/surfaces.js');
const { fixtures } = require('../../serve');
const { Variants } = require('./variants');
const { createControl } = require('./control');
const { STATES } = require('../../../src/main/dapps/dapp-state');

const ROOT = path.resolve(__dirname, '..', '..');
const { SECTIONS, NOT_REACHABLE, lines, controls, mount } = surfaces;
const all = lines();
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

/** The ids a fixture gives its buttons through the lab harness. */
function buttonIds(label) {
  const dir = path.join(ROOT, label);
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(js|html)$/.test(f))
    .flatMap((f) => [...read(label, f).matchAll(/\bid: '([^']+)'/g)].map((m) => m[1]));
}

describe('the lines', () => {
  test('ids are unique, and each says how it is reached and what appears', () => {
    const ids = all.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
    for (const l of all) {
      expect([l.id, /^[a-z0-9-]+$/.test(l.id), Boolean(l.title)]).toEqual([l.id, true, true]);
      if (l.unreachable) {
        expect([l.id, l.steps, l.unreachable.length > 20]).toEqual([l.id, undefined, true]);
        continue;
      }
      expect([l.id, l.steps.length > 0, l.see.length > 20]).toEqual([l.id, true, true]);
      for (const c of controls(l)) {
        const kinds = [
          'dapp',
          'url',
          'details',
          'swarm',
          'ipfs',
          'rad',
          'action',
          'actions',
          'say',
        ];
        expect([l.id, kinds.filter((k) => k in c).length]).toEqual([l.id, 1]);
        if (!c.say) expect([l.id, Boolean(c.label)]).toEqual([l.id, true]);
      }
    }
  });

  test('every screen of the inventory has a line, or a reason for having none', () => {
    const covered = new Set(all.flatMap((l) => l.covers));
    const excused = NOT_REACHABLE.filter((n) => n.id).map((n) => n.id);
    expect(
      Object.keys(UI_INVENTORY).filter((id) => !covered.has(id) && !excused.includes(id))
    ).toEqual([]);
    // No line and no excuse names a screen the inventory does not have.
    expect([...covered, ...excused].filter((id) => !UI_INVENTORY[id])).toEqual([]);
    // An excuse is for what no line shows.
    expect(excused.filter((id) => covered.has(id))).toEqual([]);
    for (const n of NOT_REACHABLE)
      expect([n.what, n.what.length > 5, n.why.length > 20]).toEqual([n.what, true, true]);
    // A line that cannot be shown covers nothing.
    for (const l of all.filter((x) => x.unreachable)) expect([l.id, l.covers]).toEqual([l.id, []]);
  });

  test('each of the banner’s states has a line, in the table’s order and by its label', () => {
    const stated = all.filter((l) => l.state);
    expect(stated.map((l) => l.state)).toEqual(STATES.map((s) => s.id));
    STATES.forEach((s, i) => expect(stated[i].title).toBe(`${i + 1} · ${s.label}`));
    // The one state nothing here produces is also in the list of what is not reachable.
    const cannot = stated.filter((l) => l.unreachable).map((l) => l.state);
    expect(cannot).toEqual(['provider-unavailable']);
    expect(NOT_REACHABLE.some((n) => /Provider unavailable/.test(n.what))).toBe(true);
  });

  test('every prompt the chrome can show has a line', () => {
    const chrome = fs.readFileSync(path.join(ROOT, '..', 'src/renderer/lib/dapps-ui.js'), 'utf8');
    const map = chrome.match(/const show = \{([\s\S]*?)\}\[prompt\.kind\]/)[1];
    const kinds = [...map.matchAll(/^\s*'?([a-z-]+)'?:/gm)].map((m) => m[1]);
    const covered = new Set(all.flatMap((l) => l.covers));
    expect(kinds.filter((k) => !covered.has(`prompt.${k}`))).toEqual([]);
  });

  test('links lead to fixtures and to buttons they have', () => {
    const known = fixtures();
    const ids = Object.fromEntries(known.map((f) => [f, buttonIds(f)]));
    for (const l of all)
      for (const c of controls(l)) {
        for (const label of [c.dapp, c.details, c.swarm].filter(Boolean))
          expect([l.id, known.includes(label)]).toEqual([l.id, true]);
        for (const id of `${c.run || ''},${c.mark || ''}`.split(',').filter(Boolean))
          expect([l.id, id, ids[c.dapp].includes(id)]).toEqual([l.id, id, true]);
        // Only a fixture on the lab harness presses its own buttons.
        if (c.run || c.mark)
          expect([l.id, /_common\/lab\.js/.test(read(c.dapp, 'index.html'))]).toEqual([l.id, true]);
      }
  });

  test('actions exist, with variants and fixtures that exist', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'surfaces-'));
    const control = createControl({
      home,
      profileDir: path.join(home, 'profile'),
      port: 1,
      url: (label) => `http://${label}.localhost:1/`,
      freedom: {},
      variants: new Variants(),
      model: { baseUrl: 'http://127.0.0.1:2/v1' },
      stacks: {},
      fixtures,
    });
    fs.rmSync(home, { recursive: true, force: true });
    const variants = new Variants().list();
    const known = fixtures();
    const asked = all
      .flatMap((l) => controls(l))
      .flatMap((c) => c.actions || (c.action ? [c] : []));
    expect(asked.length).toBeGreaterThan(20);
    for (const a of asked) {
      expect(control.actionNames).toContain(a.action);
      if (a.action === 'variant') expect(variants[a.args.label].names).toContain(a.args.name);
      if (['custody', 'allowance'].includes(a.action)) expect(known).toContain(a.args.label);
    }
    // What a line prepares, Reset undoes.
    const reset = SECTIONS.find((s) => s.id === 'reset')
      .lines.flatMap(controls)
      .flatMap((c) => c.actions || [c]);
    const undone = (a) =>
      reset.some(
        (r) =>
          r.action === a.action &&
          r.args?.label === a.args?.label &&
          (a.action === 'variant'
            ? r.args.name === 'base'
            : a.action === 'custody'
              ? r.args.held === false
              : r.args.bytes === 1024 ** 3)
      );
    for (const a of asked.filter((x) => ['variant', 'custody', 'allowance'].includes(x.action)))
      expect([a.action, a.args.label, undone(a)]).toEqual([a.action, a.args.label, true]);
    expect(reset.some((r) => r.action === 'old-identity')).toBe(true);
  });

  test('a line’s guide step exists', () => {
    const steps = GUIDE.flatMap((s) => s.steps.map((t) => t.id));
    for (const l of all.filter((x) => x.guide)) expect(steps).toContain(l.guide);
  });

  test('the Agent’s lines take the tab before the call, in the tab they share', () => {
    const held = all.filter((l) => controls(l).some((c) => c.held && c.run));
    expect(held.length).toBeGreaterThan(3);
    for (const l of held.filter((x) => x.id !== 'custody-release')) {
      const flat = controls(l);
      const opened = flat.findIndex((c) => c.held && !c.run);
      const taken = flat.findIndex((c) => c.action === 'custody' && c.args.held);
      const called = flat.findIndex((c) => c.held && c.run);
      expect([l.id, opened >= 0 && opened < taken && taken < called]).toEqual([l.id, true]);
    }
  });
});

describe('the Prompt lab', () => {
  test('every button has an id of its own, the earlier ones kept', () => {
    const src = read('prompts', 'app.js');
    const ids = [...src.matchAll(/\bid: '([^']+)'/g)].map((m) => m[1]);
    expect(ids.length).toBe([...src.matchAll(/\blabel: '/g)].length);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      'req-files',
      'req-all',
      'safe-set',
      'safe-get',
      'file-text',
      'file-big',
      'swarm-publish',
    ])
      expect(ids).toContain(id);
  });

  test('every call of its that raises a prompt has a line', () => {
    const run = new Set(
      all
        .flatMap((l) => controls(l))
        .flatMap((c) => (c.dapp === 'prompts' ? [c.run, c.mark] : []))
        .filter(Boolean)
        .flatMap((r) => r.split(','))
    );
    const ids = buttonIds('prompts').filter((id) => /^(swarm|radicle)-/.test(id));
    expect(ids.length).toBeGreaterThan(9);
    expect(ids.filter((id) => !run.has(id) && id !== 'radicle-connect')).toEqual([]);
  });
});

// -- a stand-in DOM -------------------------------------------------------------

class FakeNode {
  constructor(tag, text = '') {
    Object.assign(this, { tagName: tag, own: text, children: [], style: {}, listeners: {} });
    this.className = '';
  }
  get textContent() {
    return this.own + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.own = String(v);
    this.children = [];
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  appendChild(node) {
    this.children.push(node);
    return node;
  }
  prepend(node) {
    this.children.unshift(node);
  }
  replaceChildren(...nodes) {
    this.own = '';
    this.children = nodes;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  scrollIntoView() {
    this.scrolled = true;
  }
  /** A press: the listeners, then `onclick`; what they started is handed back. */
  click() {
    const event = { preventDefault: () => (event.prevented = true) };
    const started = (this.listeners.click || []).map((fn) => fn(event));
    return Promise.all([...started, this.onclick?.(event)]).then(() => event);
  }
  all() {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
}

function fakeDocument(ids) {
  const roots = ids.map((id) => Object.assign(new FakeNode('div'), { id }));
  const everything = () => roots.flatMap((r) => r.all());
  const doc = {
    roots: Object.fromEntries(roots.map((r) => [r.id, r])),
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => new FakeNode('#text', text),
    getElementById: (id) => everything().find((n) => n.id === id) || null,
    querySelector: (sel) => doc.getElementById(sel.slice(1)),
    everything,
  };
  return doc;
}

describe('the fixtures’ own presses (_common/lab.js)', () => {
  function lab(hash) {
    const document = fakeDocument(['log', 'groups']);
    const window = new FakeNode('window');
    vm.runInNewContext(read('_common', 'lab.js'), {
      window,
      document,
      location: { hash },
      URLSearchParams,
      setTimeout,
      Date,
    });
    const log = () =>
      document.roots.log.children.map((p) => [
        p.className,
        p.textContent.slice(p.textContent.indexOf('  ') + 2),
      ]);
    return {
      document,
      window,
      log,
      fire: (type) => Promise.all(window.listeners[type].map((fn) => fn({}))),
    };
  }

  test('#run presses the named buttons once loaded, each after the one before', async () => {
    const { window, log, fire } = lab('#run=second,first');
    const order = [];
    let release;
    window.lab.group('Test', [
      { label: 'First', id: 'first', run: async () => order.push('first') },
      {
        label: 'Second',
        id: 'second',
        run: () => new Promise((r) => (release = r)).then(() => order.push('second')),
      },
      { label: 'Unnamed', run: async () => order.push('unnamed') },
    ]);
    expect(order).toEqual([]); // nothing before the page has loaded
    const done = fire('load');
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual([]); // the first waits for the second's answer
    release();
    await done;
    expect(order).toEqual(['second', 'first']);
    expect(log().map(([cls]) => cls)).toEqual(['pass', 'pass']);
  });

  test('a button it does not have is said, and the rest still run; a new address runs again', async () => {
    const page = lab('#run=nope,first');
    let presses = 0;
    page.window.lab.group('Test', [{ label: 'First', id: 'first', run: async () => ++presses }]);
    await page.fire('load');
    expect(presses).toBe(1);
    expect(page.log()).toContainEqual(['fail', '#run=nope: no such button here']);
    await page.fire('hashchange');
    expect(presses).toBe(2);
  });

  test('#mark outlines a button and presses nothing; no address, nothing', async () => {
    const page = lab('#mark=first');
    let presses = 0;
    page.window.lab.group('Test', [{ label: 'First', id: 'first', run: async () => ++presses }]);
    await page.fire('load');
    const button = page.document.getElementById('first');
    expect([presses, button.scrolled, Boolean(button.style.outline)]).toEqual([0, true, true]);
    expect(page.log()).toEqual([['wait', 'Press “First”, the outlined button']]);
    const plain = lab('');
    plain.window.lab.group('Test', [{ label: 'First', id: 'first', run: async () => ++presses }]);
    await plain.fire('load');
    expect([presses, plain.log()]).toEqual([0, []]);
  });

  test('again() gives the last permission up when held, so a sheet is due', async () => {
    const { window } = lab('');
    const calls = [];
    const dapp = (held) => ({
      getCapabilities: async () => ({ capabilities: held.map((id) => ({ id })) }),
      relinquish: async (p) => calls.push(['relinquish', p.capabilities]),
      requestCapabilities: async (p) => calls.push(['request', p.capabilities.map((c) => c.id)]),
    });
    await window.lab.again(dapp(['a', 'b']), ['a', 'b']);
    await window.lab.again(dapp(['a']), ['a', 'b']);
    expect(calls).toEqual([
      ['relinquish', ['b']],
      ['request', ['a', 'b']],
      ['request', ['a', 'b']],
    ]);
  });
});

describe('the page (guide/surfaces.js)', () => {
  const state = {
    port: 8768,
    variants: {
      changing: { current: 'v1.1', names: [] },
      signed: { current: 'base', names: [] },
    },
    identitySetAside: false,
    stacks: {
      swarm: { ok: true, refs: { prompts: 'ab'.repeat(32) } },
      ipfs: { ok: false, reason: 'port 5001 is taken' },
      radicle: { ok: true, rid: 'rad:z3test' },
    },
  };

  async function page({ launcher = true, answers = {} } = {}) {
    const doc = fakeDocument(['nav', 'list', 'alone', 'now']);
    const calls = [];
    const fetch = async (url, init) => {
      if (!launcher) throw new Error('no launcher');
      if (url === '/_ctl/state') return { ok: true, json: async () => state };
      const name = url.slice('/_ctl/'.length);
      calls.push([name, JSON.parse(init.body), init.headers['X-Guide']]);
      const error = answers[name];
      return error
        ? { ok: false, status: 500, json: async () => ({ error }) }
        : { ok: true, json: async () => ({ ok: true, result: true }) };
    };
    const opened = [];
    const open = (url, name) => opened.push([url.replace(/\?t=\d+/, '?t=…'), name, calls.length]);
    await mount(doc, { location: { port: '8768', hash: '' }, fetch, open });
    const line = (id) => doc.getElementById(`line-${id}`);
    const within = (id, tag, text) =>
      line(id)
        .all()
        .find((n) => n.tagName === tag && n.textContent === text);
    /** The status written beside a control. */
    const beside = (id, node) => {
      const li = line(id)
        .all()
        .find((n) => n.children.includes(node));
      return li.children[li.children.indexOf(node) + 1];
    };
    return { doc, calls, opened, line, within, beside };
  }

  test('draws a line for each surface, numbered when it has steps to take in order', async () => {
    const { doc, line } = await page();
    for (const l of all) expect([l.id, Boolean(line(l.id))]).toEqual([l.id, true]);
    const drawn = doc.everything().filter((n) => n.tagName === 'article');
    expect(drawn.length).toBe(all.length + NOT_REACHABLE.length);
    expect(doc.roots.nav.children.length).toBe(SECTIONS.length + 1);
    expect(doc.roots.alone.hidden).toBe(true);
    expect(doc.roots.now.textContent).toContain(
      'Changing dapp “v1.1”, Signed check its own manifest'
    );
    const steps = (id) =>
      line(id)
        .all()
        .find((n) => n.tagName === 'ol');
    expect(steps('launcher').className).toBe('steps');
    expect(steps('storage').className).toBe('steps numbered');
    expect(steps('storage').children.length).toBe(3);
    expect(line('state-provider-unavailable').textContent).toContain('Cannot be shown here.');
    expect(steps('state-provider-unavailable')).toBeUndefined();
    // A network that is down is said on the line, and its link is off with the reason.
    const ipfs = line('sheet-raw-key')
      .all()
      .find((n) => n.textContent === 'IPFS check by CID');
    expect([ipfs.tagName, ipfs.disabled, ipfs.title]).toEqual([
      'button',
      true,
      'port 5001 is taken',
    ]);
    expect(line('swarm-publish').textContent).not.toContain('Needs the local');
  });

  test('a fixture link carries the button to press; Freedom’s pages go through the launcher', async () => {
    const { calls, within, beside } = await page();
    const lab = within('unlock', 'a', 'Prompt lab: Read the value');
    expect([lab.href, lab.target, lab.rel]).toEqual([
      'http://prompts.localhost:8768/#run=safe-get',
      surfaces.TAB,
      undefined,
    ]);
    const marked = within('storage', 'a', 'Open Prompt lab');
    expect(marked.href).toBe('http://prompts.localhost:8768/#mark=file-big');
    const launcher = within('launcher', 'button', 'freedom://dapps');
    await launcher.click();
    const details = within('details', 'button', 'Details of Prompt lab');
    await details.click();
    const swarm = within('sheet-raw-key', 'button', 'Prompt lab on Swarm');
    await swarm.click();
    expect(calls).toEqual([
      ['open', { target: 'freedom://dapps' }, '1'],
      ['open', { target: 'freedom://dapps/dev%3Aprompts%3A8768' }, '1'],
      ['open', { target: `bzz://${'ab'.repeat(32)}/` }, '1'],
    ]);
    // An open that worked leaves nothing to say.
    expect(beside('launcher', launcher).textContent).toBe('');
  });

  test('every fixture link leads into one tab, loaded afresh, with the Agent’s hold lifted first', async () => {
    const { calls, opened, within } = await page();
    expect(surfaces.handedOver()).toEqual(['prompts']);
    const other = within('state-key-change', 'a', 'Open Signed check');
    const pressed = await other.click();
    // The hold is lifted before the tab is led on, and the link itself is not followed.
    expect(pressed.prevented).toBe(true);
    expect(calls).toEqual([['custody', { label: 'prompts', held: false }, '1']]);
    expect(opened).toEqual([['http://signed.localhost:8768/?t=…', surfaces.TAB, 1]]);
    const lab = within('unlock', 'a', 'Prompt lab: Read the value');
    await lab.click();
    expect(opened[1]).toEqual(['http://prompts.localhost:8768/?t=…#run=safe-get', surfaces.TAB, 2]);
  });

  test('a link of the Agent’s lines keeps the hold: the browser follows it into the same tab', async () => {
    const { calls, opened, within } = await page();
    const first = within('custody-safe-read', 'a', 'Open Prompt lab');
    const call = within('custody-safe-read', 'a', 'In that tab: Read the value');
    expect([first.target, call.target]).toEqual([surfaces.TAB, surfaces.TAB]);
    const pressed = await call.click();
    expect([pressed.prevented, calls, opened]).toEqual([undefined, [], []]);
    expect(call.href).toMatch(/^http:\/\/prompts\.localhost:8768\/\?t=\d+#run=safe-get$/);
  });

  test('a release that fails or hangs does not keep a link from opening', async () => {
    const { opened, within } = await page({ answers: { custody: 'open prompts in a tab first' } });
    await within('unlock', 'a', 'Prompt lab: Read the value').click();
    expect(opened.length).toBe(1);
  });

  test('a control call says beside its button what became of it', async () => {
    const { calls, within, beside } = await page({
      answers: { custody: 'open prompts in a tab first' },
    });
    const take = within('custody-safe-read', 'button', 'Agent takes that tab');
    expect(take.disabled).toBe(false);
    await take.click();
    expect(calls).toEqual([['custody', { label: 'prompts', held: true }, '1']]);
    const failed = beside('custody-safe-read', take);
    expect([failed.textContent, failed.className]).toEqual([
      'open prompts in a tab first',
      'status bad',
    ]);
    expect(take.disabled).toBe(false);
    // Releasing a hold when no tab is open is nothing to do, not a failure.
    const release = within('reset-agent', 'button', 'Release the Agent’s hold');
    await release.click();
    expect([
      beside('reset-agent', release).textContent,
      beside('reset-agent', release).className,
    ]).toEqual(['nothing to do', 'status ok']);
    const lock = within('unlock', 'button', 'Lock the identity');
    await lock.click();
    expect(beside('unlock', lock).textContent).toBe('done');
  });

  test('Reset runs its four calls in order and names the one that failed', async () => {
    const ok = await page();
    const reset = ok.within('reset-all', 'button', 'Reset');
    await reset.click();
    expect(
      ok.calls.map(([name, body]) => [name, body.label, body.name ?? body.bytes ?? body.held])
    ).toEqual([
      ['custody', 'prompts', false],
      ['allowance', 'prompts', 1024 ** 3],
      ['variant', 'changing', 'base'],
      ['variant', 'signed', 'base'],
    ]);
    expect(ok.beside('reset-all', reset).textContent).toBe('done');
    const bad = await page({ answers: { allowance: 'Freedom is not running' } });
    const again = bad.within('reset-all', 'button', 'Reset');
    await again.click();
    expect(bad.beside('reset-all', again).textContent).toBe('allowance: Freedom is not running');
    expect(bad.calls.map(([name]) => name)).toEqual(['custody', 'allowance']);
  });

  test('without the launcher the links stay and the buttons are off', async () => {
    const { doc, opened, within, line } = await page({ launcher: false });
    expect(doc.roots.alone.hidden).toBe(false);
    expect(within('unlock', 'button', 'Lock the identity').disabled).toBe(true);
    const lab = within('unlock', 'a', 'Prompt lab: Read the value');
    const pressed = await lab.click();
    expect([pressed.prevented, opened]).toEqual([undefined, []]);
    expect(lab.href).toMatch(/\?t=\d+#run=safe-get$/);
    const page1 = within('launcher', 'a', 'freedom://dapps');
    expect([page1.target, page1.rel]).toEqual(['_blank', 'noopener']);
    expect(within('launcher', 'a', 'freedom://dapps').href).toBe('freedom://dapps');
    expect(line('swarm-publish').textContent).toContain('Needs the local swarm network');
  });
});

describe('the files', () => {
  test('the page has what its script fills, and the guide links to it', () => {
    const html = read('guide', 'surfaces.html');
    for (const id of ['nav', 'list', 'alone', 'now']) expect(html).toContain(`id="${id}"`);
    expect(html).toContain('<script src="./surfaces.js"></script>');
    expect(html).toContain('<title>All surfaces</title>');
    expect(read('guide', 'index.html')).toContain('<a href="./surfaces.html">All surfaces</a>');
  });
});
