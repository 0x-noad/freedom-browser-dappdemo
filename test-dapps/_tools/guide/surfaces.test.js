// The Surfaces dApp (test-dapps/surfaces/) cannot fall behind: every pane case
// of the guide's inventory has a button or a stated reason for having none,
// every state of the banner's table has its button, every action, manifest
// and call a button names exists, and the control endpoint answers this dApp
// for itself alone. The page's engine and the fixtures' `#run=` are also run
// here against a stand-in DOM, since nothing else exercises them without the
// app.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const http = require('http');
const { UI_INVENTORY } = require('../../guide/steps.js');
const page = require('../../surfaces/buttons.js');
const { fixtures, start } = require('../../serve');
const { Variants, buildVariants } = require('./variants');
const { createControl, CALLERS } = require('./control');
const { STATES } = require('../../../src/main/dapps/dapp-state');
const { validateManifest } = require('../../../src/main/dapps/manifest-validator');
const {
  verifyManifestSignature,
  verifyRotation,
} = require('../../../src/main/dapps/manifest-signature');

const ROOT = path.resolve(__dirname, '..', '..');
const { LABEL, ALL, SECTIONS, CALLS, NO_BUTTON, PANE_FAMILIES } = page;
const all = page.buttons();
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const STEP_KINDS = ['ready', 'manifest', 'restart', 'ctl', 'open', 'call', 'wait', 'say'];
const kindOf = (step) => STEP_KINDS.filter((k) => k in step);

/** A control endpoint over a stand-in Freedom that notes what it was asked. */
function harness() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'surfaces-'));
  const calls = [];
  const control = createControl({
    home,
    profileDir: path.join(home, 'profile'),
    port: 1,
    url: (label) => `http://${label}.localhost:1/`,
    freedom: new Proxy(
      {},
      {
        get:
          (_t, name) =>
          async (...args) => {
            calls.push([name, ...args]);
            return name === 'readyDapp' ? { added: true, did: [] } : true;
          },
      }
    ),
    variants: new Variants(),
    model: { baseUrl: 'http://127.0.0.1:2/v1' },
    stacks: {},
    fixtures,
  });
  return { control, calls, home, stop: () => fs.rmSync(home, { recursive: true, force: true }) };
}

describe('the buttons', () => {
  test('ids are unique, and each says what should appear and how it is brought about', () => {
    const ids = all.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
    expect(SECTIONS.map((s) => s.id)).toEqual([
      'pages',
      'sheets',
      'notices',
      'prompts',
      'states',
      'reset',
    ]);
    for (const b of all) {
      expect([b.id, /^[a-z0-9-]+$/.test(b.id), Boolean(b.label), b.see.length > 15]).toEqual([
        b.id,
        true,
        true,
        true,
      ]);
      expect([b.id, Array.isArray(b.covers)]).toEqual([b.id, true]);
      if (b.disabled) {
        expect([b.id, b.steps, b.disabled.length > 20]).toEqual([b.id, undefined, true]);
        continue;
      }
      expect([b.id, b.steps.length > 0]).toEqual([b.id, true]);
      for (const s of b.steps) expect([b.id, kindOf(s).length]).toEqual([b.id, 1]);
    }
  });

  test('every pane case of the inventory has a button, or a reason for having none', () => {
    const pane = Object.keys(UI_INVENTORY).filter((id) => PANE_FAMILIES.includes(id.split('.')[0]));
    expect(pane.length).toBeGreaterThan(60);
    // A button that cannot be shown covers nothing.
    for (const b of all.filter((x) => x.disabled)) expect([b.id, b.covers]).toEqual([b.id, []]);
    const covered = new Set(all.flatMap((b) => b.covers));
    const excused = NO_BUTTON.map((n) => n.id);
    expect(pane.filter((id) => !covered.has(id) && !excused.includes(id))).toEqual([]);
    // No button and no excuse names a case the inventory does not have.
    expect([...covered, ...excused].filter((id) => !UI_INVENTORY[id])).toEqual([]);
    // An excuse is for what no button shows.
    expect(excused.filter((id) => covered.has(id))).toEqual([]);
    expect(new Set(excused).size).toBe(excused.length);
    for (const n of NO_BUTTON)
      expect([n.id, n.what.length > 5, n.why.length > 20]).toEqual([n.id, true, true]);
  });

  test('each of the banner’s thirteen states has a button, by its label', () => {
    const stated = all.filter((b) => b.state);
    expect(STATES).toHaveLength(13);
    expect(stated.map((b) => b.state).sort()).toEqual(STATES.map((s) => s.id).sort());
    for (const b of stated)
      expect([b.id, b.label]).toEqual([b.id, STATES.find((s) => s.id === b.state).label]);
    expect(stated.every((b) => SECTIONS.find((s) => s.id === 'states').buttons.includes(b))).toBe(
      true
    );
  });

  test('every prompt the chrome can show has a button', () => {
    const chrome = fs.readFileSync(path.join(ROOT, '..', 'src/renderer/lib/dapps-ui.js'), 'utf8');
    const map = chrome.match(/const show = \{([\s\S]*?)\}\[prompt\.kind\]/)[1];
    const kinds = [...map.matchAll(/^\s*'?([a-z-]+)'?:/gm)].map((m) => m[1]);
    const covered = new Set(all.flatMap((b) => b.covers));
    expect(kinds.filter((k) => !covered.has(`prompt.${k}`))).toEqual([]);
  });

  test('every action, manifest and call a button names exists', () => {
    const h = harness();
    const names = new Variants().list()[LABEL].names;
    const steps = all.flatMap((b) => (b.steps || []).map((s) => [b.id, s]));
    expect(steps.length).toBeGreaterThan(120);
    for (const needed of ['ready', 'manifest', 'restart-here', 'open', 'facts'])
      expect(h.control.actionNames).toContain(needed);
    for (const [id, s] of steps) {
      if (s.ctl)
        expect([id, s.ctl, h.control.actionNames.includes(s.ctl)]).toEqual([id, s.ctl, true]);
      if (s.manifest)
        expect([id, s.manifest, names.includes(s.manifest)]).toEqual([id, s.manifest, true]);
      if (s.ready)
        expect([id, ['added', 'not-added', 'keep'].includes(s.ready)]).toEqual([id, true]);
      if ('restart' in s)
        expect([id, [null, 'aside', 'back'].includes(s.restart)]).toEqual([id, true]);
      if (s.call) expect([id, s.call, typeof CALLS[s.call]]).toEqual([id, s.call, 'function']);
      if (s.open)
        expect([id, s.open === 'details' || s.open.startsWith('freedom://')]).toEqual([id, true]);
      // A button acts on this dApp: no step names another fixture.
      expect([id, s.args?.label]).toEqual([id, undefined]);
    }
    h.stop();
    // Every call is some button's.
    const used = new Set(steps.map(([, s]) => s.call).filter(Boolean));
    expect(
      Object.keys(CALLS).filter((c) => !used.has(c) && !['file-private', 'safe-set'].includes(c))
    ).toEqual([]);
  });

  test('only Freedom’s own pages open a tab, and nothing leads to another fixture', () => {
    const opening = all.filter((b) => (b.steps || []).some((s) => s.open));
    expect(opening.map((b) => b.id)).toEqual(SECTIONS[0].buttons.map((b) => b.id));
    expect(opening.map((b) => b.steps[0].open)).toEqual([
      'freedom://dapps',
      'details',
      'freedom://dapps/log',
      'freedom://files',
      'freedom://publish',
    ]);
    for (const f of ['buttons.js', 'app.js', 'index.html']) {
      const src = read(LABEL, f);
      expect([f, /location\.(href|assign|replace)|window\.open|target="_blank"/.test(src)]).toEqual(
        [f, false]
      );
      expect([f, /\.localhost/.test(src)]).toEqual([f, false]);
    }
  });

  test('what a button prepares, Reset undoes, and each has a button of its own', () => {
    const reset = SECTIONS.find((s) => s.id === 'reset').buttons;
    expect(reset[0].steps).toEqual([{ ready: 'keep' }, { manifest: 'base' }]);
    const single = reset.flatMap((b) => b.steps);
    const has = (ctl, args) =>
      single.some((s) => s.ctl === ctl && JSON.stringify(s.args || {}) === JSON.stringify(args));
    expect(single).toContainEqual({ manifest: 'base' });
    expect(has('allowance', { bytes: 1024 ** 3 })).toBe(true);
    expect(has('custody', { held: false })).toBe(true);
    expect(has('budgets', {})).toBe(true);
    expect(has('pause', { paused: false })).toBe(true);
    expect(has('provider-down', { on: false })).toBe(true);
  });

  test('the storage prompt follows the press in one document; the Agent’s calls are made under its hold', () => {
    const storage = all.find((b) => b.covers.includes('prompt.storage'));
    expect(storage.gesture).toBe(true);
    expect(storage.steps.some((s) => s.manifest || 'restart' in s)).toBe(false);
    const agent = all.filter((b) => b.id.startsWith('prompt-agent-'));
    expect(agent.length).toBe(8);
    for (const b of agent) {
      const at = (test) => b.steps.findIndex(test);
      const held = at((s) => s.ctl === 'custody' && s.args.held);
      // The Agent's own call is the last one: a file it acts on is written first, unheld.
      const called = b.steps.findLastIndex((s) => s.call);
      const released = at((s) => s.ctl === 'custody' && !s.args.held);
      expect([b.id, held >= 0 && held < called && called < released]).toEqual([b.id, true]);
      const before = at((s) => s.call);
      if (before !== called) expect([b.id, before < held]).toEqual([b.id, true]);
    }
  });
});

describe('this dApp’s manifests', () => {
  const own = JSON.parse(read(LABEL, 'freedom-manifest.json'));
  const v = buildVariants()[LABEL];
  const parsed = (name) => JSON.parse(v[name].body);

  test('its own is valid, signed, and declares what the buttons ask for', () => {
    const r = validateManifest(own, { scheme: 'dev' });
    expect(r.errors).toBeUndefined();
    expect(own.name).toBe('Surfaces');
    expect(r.capabilityIds).toEqual(ALL);
    expect(verifyManifestSignature(own)).toEqual({ ok: true, publicKey: own.publicKey });
  });

  test('the variants are what their names say', () => {
    // The same bytes as the file: no update to a record added from it.
    expect(v.signed.body).toBe(read(LABEL, 'freedom-manifest.json'));
    expect(parsed('unsigned').publicKey).toBeUndefined();
    expect(parsed('unsigned').version).toBe(own.version);
    for (const name of ['v1.1', 'v2', 'needs-newer', 'unknown-provider']) {
      const m = parsed(name);
      expect([name, validateManifest(m, { scheme: 'dev' }).ok, m.publicKey]).toEqual([
        name,
        true,
        own.publicKey,
      ]);
      expect([name, verifyManifestSignature(m).ok, m.version > own.version]).toEqual([
        name,
        true,
        true,
      ]);
    }
    const two = validateManifest(parsed('v2'), { scheme: 'dev' }).capabilityIds;
    expect(two).toContain('files:read');
    expect(two).not.toContain('swarm:messaging');
    expect(parsed('needs-newer').minSpecVersion).toBe('9');
    expect(
      validateManifest(parsed('unknown-provider'), { scheme: 'dev' }).unknownProviders
    ).toEqual(['camera']);
    expect(verifyRotation(parsed('rotated'))).toEqual({ ok: true, from: own.publicKey });
    expect(verifyManifestSignature(parsed('rotated')).ok).toBe(true);
    expect(parsed('rotated').publicKey).not.toBe(own.publicKey);
    expect(verifyManifestSignature(parsed('new-key')).ok).toBe(true);
    expect(parsed('new-key').publicKey).not.toBe(own.publicKey);
    expect(parsed('new-key').rotation).toBeUndefined();
    expect(v.missing.status).toBe(404);
    expect(validateManifest(parsed('invalid'), { scheme: 'dev' }).ok).toBe(false);
  });
});

describe('the control endpoint, asked by this dApp', () => {
  test('answers it on its own origin, for itself alone', async () => {
    const h = harness();
    expect(CALLERS).toEqual(['guide', LABEL]);
    const { server, port } = await start(0, {
      control: h.control.handle,
      controlFor: h.control.callers,
    });
    const call = (host, name, headers = {}, body = {}) =>
      new Promise((resolve) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: `/_ctl/${name}`,
            headers: {
              Host: `${host}.localhost:${port}`,
              'Content-Type': 'application/json',
              ...headers,
            },
          },
          (res) => {
            let text = '';
            res.on('data', (d) => (text += d));
            res.on('end', () => {
              let json = null;
              try {
                json = JSON.parse(text);
              } catch {
                /* a file, or a 404 of the static server */
              }
              resolve({ status: res.statusCode, body: json });
            });
          }
        );
        req.end(JSON.stringify(body));
      });
    const own = { Origin: `http://${LABEL}.localhost:1`, 'X-Guide': '1' };
    // Without the header, or from another fixture's origin: refused.
    expect((await call(LABEL, 'lock', { Origin: own.Origin })).status).toBe(403);
    expect(
      (await call(LABEL, 'lock', { Origin: 'http://prompts.localhost:1', 'X-Guide': '1' })).status
    ).toBe(403);
    // Another fixture's host has no such endpoint at all.
    expect(
      (await call('prompts', 'lock', { Origin: 'http://prompts.localhost:1', 'X-Guide': '1' })).body
    ).toBeNull();
    expect(h.calls).toEqual([]);
    // Itself: yes. Another fixture, or the guide's notes: no.
    expect((await call(LABEL, 'lock', own)).status).toBe(200);
    expect((await call(LABEL, 'allowance', own, { label: LABEL, bytes: 1024 })).status).toBe(200);
    expect((await call(LABEL, 'allowance', own, { label: 'prompts', bytes: 1024 })).status).toBe(
      403
    );
    expect((await call(LABEL, 'custody', own, { label: 'prompts', held: true })).status).toBe(403);
    expect((await call(LABEL, 'progress', own, {})).status).toBe(403);
    expect(h.calls).toEqual([['lock'], ['setAllowance', `dev:${LABEL}:1`, 1024]]);
    // The guide still acts on every fixture.
    const guide = { Origin: 'http://guide.localhost:1', 'X-Guide': '1' };
    expect((await call('guide', 'allowance', guide, { label: 'prompts', bytes: 1 })).status).toBe(
      200
    );
    await new Promise((r) => server.close(r));
    h.stop();
  });

  test('each of its actions reaches Freedom for this dApp, in this tab', async () => {
    const h = harness();
    const { server, port } = await start(0, {
      control: h.control.handle,
      controlFor: h.control.callers,
    });
    const post = (name, body) =>
      new Promise((resolve) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: `/_ctl/${name}`,
            headers: {
              Host: `${LABEL}.localhost:${port}`,
              Origin: `http://${LABEL}.localhost:1`,
              'X-Guide': '1',
            },
          },
          (res) => {
            let text = '';
            res.on('data', (d) => (text += d));
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
          }
        );
        req.end(JSON.stringify({ label: LABEL, ...body }));
      });
    const here = `http://${LABEL}.localhost:1/`;
    const key = `dev:${LABEL}:1`;
    const asked = async (name, body) => {
      h.calls.length = 0;
      const res = await post(name, body);
      return [res.status, ...h.calls];
    };
    expect(await asked('ready', { want: 'added' })).toEqual([
      200,
      ['readyDapp', here, key, 'added'],
    ]);
    expect(await asked('forget', {})).toEqual([200, ['readyDapp', here, key, 'not-added']]);
    expect((await asked('ready', { want: 'whatever' }))[0]).toBe(500);
    expect(await asked('manifest', { name: 'v1.1' })).toEqual([
      200,
      ['manifestChanged', here, key],
    ]);
    expect((await post('facts', {})).body.result.manifest).toBe('v1.1');
    // `ready` serves the dApp's own manifest again before Freedom is asked.
    await post('ready', { want: 'keep' });
    expect((await post('facts', {})).body.result.manifest).toBe('base');
    expect((await asked('manifest', { name: 'no-such' }))[0]).toBe(500);
    expect(await asked('pause', { paused: true })).toEqual([200, ['setPaused', here, key, true]]);
    expect(await asked('remove-sheet', {})).toEqual([200, ['removeSheet', here, key]]);
    expect(await asked('provider-down', { on: true })).toEqual([200, ['providerDown', key, true]]);
    expect(await asked('custody', { held: true })).toEqual([
      200,
      ['custody', here, true],
      ['nudge', key],
    ]);
    for (const name of ['review', 'sheet-back', 'show-pane']) {
      const [status, [method, prefix, selector]] = await asked(name, {});
      expect([name, status, method, prefix]).toEqual([name, 200, 'pressInWindow', here]);
      expect(selector).toMatch(/^#dapp-/);
      // The chrome has the control it presses.
      expect(fs.readFileSync(path.join(ROOT, '..', 'src/renderer/index.html'), 'utf8')).toContain(
        selector.slice(1)
      );
    }
    // Freedom comes back on this dApp's page, not on the guide.
    expect(await asked('restart-here', {})).toEqual([200, ['quit'], ['start', here]]);
    expect(await asked('restart', {})).toEqual([
      200,
      ['quit'],
      ['start', 'http://guide.localhost:1/'],
    ]);
    // Nothing to set aside in an empty profile: said, and Freedom is not left down.
    const aside = await asked('restart-here', { identity: 'aside' });
    expect(aside[0]).toBe(500);
    expect((await asked('restart-here', { identity: 'sideways' }))[0]).toBe(500);
    await new Promise((r) => server.close(r));
    h.stop();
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

  test('every call of its that raises a per-call prompt is a button of Surfaces too', () => {
    const src = read('prompts', 'app.js');
    const ids = [...src.matchAll(/\bid: '((?:swarm|radicle)-[^']+)'/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(9);
    const calls = new Set(all.flatMap((b) => (b.steps || []).map((s) => s.call)).filter(Boolean));
    const here = {
      'swarm-feed-create': 'swarm-feed-create',
      'swarm-feed-write': 'swarm-feed-write',
    };
    expect(ids.filter((id) => !calls.has(here[id] || id))).toEqual([]);
  });
});

// -- a stand-in DOM -------------------------------------------------------------

class FakeNode {
  constructor(tag, text = '') {
    Object.assign(this, { tagName: tag, own: text, children: [], style: {}, listeners: {} });
    this.className = '';
    const names = () => new Set(this.className.split(' ').filter(Boolean));
    const put = (set) => (this.className = [...set].join(' '));
    this.classList = {
      add: (c) => put(names().add(c)),
      remove: (c) => {
        const set = names();
        set.delete(c);
        put(set);
      },
      contains: (c) => names().has(c),
    };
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

describe('the page (surfaces/app.js)', () => {
  const NEXT = 'surfaces.next';

  /** The page over a stand-in DOM, launcher and window.dapp. */
  async function load({ launcher = true, stored = {}, dapp = {}, fail = {} } = {}) {
    const document = fakeDocument([
      'nav',
      'now',
      'fresh',
      'alone',
      'sections',
      'no-button',
      'clear',
      'log',
    ]);
    document.roots.fresh.checked = true;
    document.roots.alone.hidden = true;
    document.addEventListener = () => {};
    const storage = new Map(Object.entries(stored).map(([k, v]) => [k, JSON.stringify(v)]));
    const asked = [];
    const reloads = [];
    const events = {};
    const window = {
      surfacesPage: page,
      dapp: {
        on: (name, fn) => (events[name] = fn),
        getCapabilities: async () => ({ enabled: true, capabilities: [] }),
        relinquish: async () => {},
        requestCapabilities: async () => ({ enabled: true, capabilities: [{ id: 'files:own' }] }),
        ...dapp,
      },
    };
    const facts = {
      added: true,
      version: '1.0.0',
      signed: true,
      held: ALL,
      paused: false,
      pending: null,
      agentHolds: false,
      providerDown: false,
      allowance: 1024 ** 3,
      manifest: 'base',
      identitySetAside: false,
      identity: { exists: true, locked: false, sealed: false },
    };
    const fetch = async (url, init) => {
      const name = url.slice('/_ctl/'.length);
      if (!launcher) return { ok: false, status: 404, json: async () => ({}) };
      if (!init) return { ok: true, json: async () => ({ port: 8768 }) };
      const body = JSON.parse(init.body);
      if (name !== 'facts') asked.push([name, body]);
      if (fail[name]) return { ok: false, status: 500, json: async () => ({ error: fail[name] }) };
      const result =
        name === 'facts' ? facts : name === 'ready' ? { added: true, did: [] } : body.name || true;
      return { ok: true, json: async () => ({ ok: true, result }) };
    };
    vm.runInNewContext(read(LABEL, 'app.js'), {
      window,
      document,
      location: { port: '8768', reload: () => reloads.push(1) },
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, v),
        removeItem: (k) => storage.delete(k),
      },
      fetch,
      setTimeout: (fn, ms) => (ms > 1000 ? 0 : setTimeout(fn, 0)),
      clearTimeout: () => {},
      Date,
      JSON,
      Uint8Array,
      encodeURIComponent,
      console,
    });
    const settle = () => new Promise((r) => setTimeout(r, 30));
    await settle();
    const log = () =>
      document.roots.log.children.map((p) => [
        p.className,
        p.textContent.slice(p.textContent.indexOf('  ') + 2),
      ]);
    return {
      document,
      asked,
      reloads,
      events,
      log,
      settle,
      kept: () => (storage.has(NEXT) ? JSON.parse(storage.get(NEXT)) : null),
      press: async (id) => {
        document.getElementById(id).onclick();
        await settle();
      },
    };
  }

  test('draws a button for each line, its note beside it, and what has no button', async () => {
    const p = await load();
    for (const b of all) {
      const node = p.document.getElementById(b.id);
      expect([b.id, node.textContent, Boolean(node.disabled)]).toEqual([b.id, b.label, false]);
    }
    expect(p.document.roots.sections.textContent).toContain(all[0].see);
    expect(p.document.roots['no-button'].children).toHaveLength(NO_BUTTON.length);
    expect(p.document.roots.now.textContent).toContain('added, version 1.0.0, signed');
    expect(p.document.roots.alone.hidden).toBe(true);
  });

  test('a button asks the launcher for this dApp, in order, and says what the dApp was told', async () => {
    const p = await load();
    await p.press('sheet-update');
    expect(p.asked).toEqual([['ready', { label: LABEL, want: 'added' }]]);
    expect(p.log()[0]).toEqual(['pass', 'Permissions update: resolved, holds files:own']);
    expect(p.reloads).toEqual([]);
    await p.press('page-details');
    expect(p.asked[1]).toEqual([
      'open',
      { label: LABEL, target: 'freedom://dapps/dev%3Asurfaces%3A8768' },
    ]);
    await p.press('state-paused');
    expect(p.asked.slice(2)).toEqual([
      ['ready', { label: LABEL, want: 'added' }],
      ['pause', { label: LABEL, paused: true }],
    ]);
    expect(p.log()[0][1]).toMatch(/^Paused: done\. Yellow/);
  });

  test('a swapped manifest reloads this page in place, and the next document goes on from there', async () => {
    const p = await load();
    await p.press('notice-update');
    expect(p.asked).toEqual([
      ['ready', { label: LABEL, want: 'added' }],
      ['manifest', { label: LABEL, name: 'v1.1' }],
    ]);
    expect(p.reloads).toHaveLength(1);
    expect(p.log().some(([, text]) => /waiting…/.test(text))).toBe(true);
    const kept = p.kept();
    expect([kept.id, kept.index]).toEqual(['notice-update', 2]);
    // The document after the reload: the rest of the button, once.
    const next = await load({ stored: { [NEXT]: kept } });
    expect(next.asked).toEqual([['review', { label: LABEL }]]);
    expect(next.kept()).toBeNull();
    expect(next.reloads).toEqual([]);
    // Kept too long ago (another session): nothing runs by itself.
    const stale = await load({ stored: { [NEXT]: { ...kept, until: Date.now() - 1 } } });
    expect(stale.asked).toEqual([]);
  });

  test('a restart is asked onto this page and what is left is kept for when it is back', async () => {
    const p = await load();
    await p.press('state-identity-needed');
    expect(p.asked).toEqual([['restart-here', { label: LABEL, identity: 'aside' }]]);
    expect(p.kept().id).toBe('state-identity-needed');
    const back = await load({ stored: { [NEXT]: p.kept() } });
    expect(back.asked).toEqual([['show-pane', { label: LABEL }]]);
    expect(back.log()[0][1]).toMatch(/back on this page without an identity/);
    // Refused by the launcher: said, and nothing is kept.
    const no = await load({ fail: { 'restart-here': 'an identity is already set aside' } });
    await no.press('state-identity-needed');
    expect(no.log()[0]).toEqual(['fail', 'Identity needed: an identity is already set aside']);
    expect(no.kept()).toBeNull();
  });

  test('a refusal is said with its code, and the page reloads so the next press asks again', async () => {
    const refuse = async () => {
      throw {
        code: 4001,
        message: 'The user rejected the request',
        data: { reason: 'user_rejected' },
      };
    };
    const p = await load({ dapp: { requestCapabilities: refuse } });
    await p.press('sheet-update');
    expect(p.log()).toContainEqual([
      'fail',
      'Permissions update: rejected 4001 user_rejected The user rejected the request',
    ]);
    await new Promise((r) => setTimeout(r, 60));
    expect(p.reloads).toHaveLength(1);
    expect(p.kept()).toBeNull();
    // With the box unticked the document is kept, refusals and all.
    const q = await load({ dapp: { requestCapabilities: refuse } });
    q.document.roots.fresh.checked = false;
    await q.press('sheet-update');
    await new Promise((r) => setTimeout(r, 60));
    expect(q.reloads).toEqual([]);
  });

  test('a press while another button waits starts over in a new document; the storage prompt asks for the press again', async () => {
    const never = () => new Promise(() => {});
    const p = await load({ dapp: { requestCapabilities: never } });
    await p.press('sheet-update');
    await p.press('sheet-add');
    expect(p.reloads).toHaveLength(1);
    expect([p.kept().id, p.kept().index]).toEqual(['sheet-add', 0]);
    const q = await load({ dapp: { requestCapabilities: never } });
    await q.press('sheet-update');
    await q.press('prompt-storage');
    expect(q.reloads).toHaveLength(1);
    expect(q.kept()).toBeNull();
    expect(q.log()[0][1]).toMatch(/press it again/);
  });

  test('the launcher’s error is the line, and without the launcher only the dApp’s own calls are left', async () => {
    const p = await load({
      fail: { ready: 'there is no identity: create one, or bring the first one back' },
    });
    await p.press('state-connected');
    expect(p.log()[0]).toEqual([
      'fail',
      'Connected: there is no identity: create one, or bring the first one back',
    ]);
    const alone = await load({ launcher: false });
    expect(alone.document.roots.alone.hidden).toBe(false);
    expect(alone.document.roots.alone.textContent).toContain('npm run guide:dapps -- --surfaces');
    expect(alone.document.getElementById('sheet-add').disabled).toBe(true);
    expect(Boolean(alone.document.getElementById('state-identity-request').disabled)).toBe(false);
  });
});

describe('the files', () => {
  test('the page has what its script fills, and never leaves', () => {
    const html = read(LABEL, 'index.html');
    for (const id of ['nav', 'now', 'fresh', 'alone', 'sections', 'no-button', 'clear', 'log'])
      expect(html).toContain(`id="${id}"`);
    expect(html).toContain('<title>Surfaces</title>');
    expect(html.indexOf('buttons.js')).toBeLessThan(html.indexOf('app.js'));
    expect(html).not.toMatch(/<a\s/);
    expect(fixtures()).toContain(LABEL);
  });

  test('the guide links to the dApp, the old list points to it, and the launcher can open on it', () => {
    const index = read('guide', 'index.html');
    expect(index).toContain('id="surfaces-link"');
    expect(index).not.toContain('surfaces.html');
    expect(read('guide', 'app.js')).toContain('http://surfaces.localhost:${port}/');
    const old = read('guide', 'surfaces.html');
    expect(old).toContain('superseded');
    expect(old).not.toContain('surfaces.js');
    expect(read('_tools', 'guide.js')).toContain("flag('--surfaces') ? 'surfaces' : 'guide'");
  });
});
