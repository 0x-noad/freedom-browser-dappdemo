// The manual guide holds together: every screen of the inventory has a step,
// every link leads to a fixture that exists and every fixture is linked,
// every action exists, the served manifests are what their names say, the
// scripted model answers with the call it was asked for, and the control
// endpoint answers the guide (and the Surfaces dApp for itself:
// surfaces.test.js) and no other origin.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { SECTIONS, UI_INVENTORY } = require('../../guide/steps.js');
const { fixtures, start } = require('../../serve');
const { buildVariants, Variants } = require('./variants');
const { decide } = require('./model');
const { renderReport } = require('./report');
const { createControl } = require('./control');
const { validateManifest } = require('../../../src/main/dapps/manifest-validator');
const {
  verifyManifestSignature,
  verifyRotation,
} = require('../../../src/main/dapps/manifest-signature');

const REPO = path.resolve(__dirname, '..', '..', '..');
const steps = SECTIONS.flatMap((s) => s.steps);

describe('the steps', () => {
  test('ids are unique and every step says what to see', () => {
    const ids = [...SECTIONS.map((s) => s.id), ...steps.map((s) => s.id)];
    // A section and a step may share a name; the page looks sections up first.
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
    expect(ids.every((id) => /^[a-z0-9-]+$/.test(id))).toBe(true);
    for (const s of steps) expect([s.id, s.see?.length > 0]).toEqual([s.id, true]);
  });

  test('every screen of the inventory has a step, and no step names another', () => {
    const covered = new Set(steps.flatMap((s) => s.covers));
    expect(Object.keys(UI_INVENTORY).filter((id) => !covered.has(id))).toEqual([]);
    expect([...covered].filter((id) => !UI_INVENTORY[id])).toEqual([]);
  });

  test('the inventory has the prompts the chrome can show', () => {
    const chrome = fs.readFileSync(path.join(REPO, 'src/renderer/lib/dapps-ui.js'), 'utf8');
    const map = chrome.match(/const show = \{([\s\S]*?)\}\[prompt\.kind\]/)[1];
    const kinds = [...map.matchAll(/^\s*'?([a-z-]+)'?:/gm)].map((m) => m[1]);
    expect(kinds.sort()).toEqual(
      [
        'create-identity',
        'custody-safe-read',
        'custody-write',
        'per-call',
        'remove',
        'storage',
        'unlock',
      ].sort()
    );
    for (const kind of kinds) expect(UI_INVENTORY).toHaveProperty([`prompt.${kind}`]);
  });

  test('links lead to fixtures, and every fixture is linked', () => {
    const known = fixtures();
    const links = steps.flatMap((s) => s.open || []);
    for (const l of links) {
      expect(
        Object.keys(l).filter((k) => ['dapp', 'url', 'details', 'swarm', 'ipfs', 'rad'].includes(k))
      ).toHaveLength(1);
      for (const label of [l.dapp, l.details, l.swarm].filter(Boolean))
        expect(known).toContain(label);
    }
    const linked = new Set(links.map((l) => l.dapp || (l.ipfs && 'ipfs')).filter(Boolean));
    // Surfaces is opened from the guide's first line, and is no step's fixture:
    // it shows everything on itself (surfaces.test.js).
    expect(known.filter((f) => !['guide', 'surfaces'].includes(f) && !linked.has(f))).toEqual([]);
  });

  test('actions exist, with variants that exist', () => {
    const { actions, stop } = harness();
    const all = new Variants().list();
    for (const a of steps.flatMap((s) => s.act || [])) {
      expect(actions).toContain(a.action);
      if (a.action === 'variant') expect(all[a.args.label].names).toContain(a.args.name);
    }
    stop();
  });
});

describe('the manifests', () => {
  test('every fixture manifest of the guide is valid', () => {
    for (const label of ['guide', 'prompts', 'reader', 'changing', 'wallet']) {
      const m = JSON.parse(
        fs.readFileSync(path.join(REPO, 'test-dapps', label, 'freedom-manifest.json'), 'utf8')
      );
      expect([label, validateManifest(m, { scheme: 'dev' }).errors]).toEqual([label, undefined]);
    }
  });

  test('the variants are what their names say', () => {
    const { changing, signed } = buildVariants();
    const parsed = (v) => JSON.parse(v.body);
    expect(changing.missing.status).toBe(404);
    expect(validateManifest(parsed(changing.invalid), { scheme: 'dev' }).ok).toBe(false);
    for (const name of ['v1.1', 'v2', 'needs-newer', 'unknown-provider'])
      expect(validateManifest(parsed(changing[name]), { scheme: 'dev' }).ok).toBe(true);
    const base = JSON.parse(
      fs.readFileSync(path.join(REPO, 'test-dapps/signed/freedom-manifest.json'), 'utf8')
    );
    expect(parsed(signed.update).publicKey).toBe(base.publicKey);
    for (const name of ['update', 'rotated', 'new-key'])
      expect(verifyManifestSignature(parsed(signed[name])).ok).toBe(true);
    expect(verifyRotation(parsed(signed.rotated))).toEqual({ ok: true, from: base.publicKey });
    expect(parsed(signed['new-key']).rotation).toBeUndefined();
    expect(parsed(signed.unsigned).publicKey).toBeUndefined();
  });
});

describe('the scripted model', () => {
  const url = (label) => `http://${label}.localhost:8768/`;
  const tools = ['browser_create_tab', 'dapp_files_list', 'dapp_files_read', 'dapp_files_add'];
  const user = (content) => ({ role: 'user', content });
  const tool = (content) => ({ role: 'tool', content });
  const ask = (messages, t = tools) => decide({ messages, tools: t, url });

  test('holds a tab, lists, reads and adds', () => {
    expect(ask([user('hold safe')]).call).toEqual(['browser_create_tab', { url: url('safe') }]);
    expect(ask([user('hold safe'), tool('ok')]).say).toContain('hold that tab');
    expect(ask([user('list files')]).call[0]).toBe('dapp_files_list');
    const listed = tool(
      JSON.stringify({ items: [{ author: 'user', name: 'a.txt', type: 'text/plain' }] })
    );
    expect(ask([user('read a file'), listed]).call).toEqual([
      'dapp_files_read',
      { author: 'user', name: 'a.txt' },
    ]);
    expect(ask([user('add a file')]).call[0]).toBe('dapp_files_add');
  });

  test('says so without the tool, and knows nothing else', () => {
    expect(ask([user('add a file')], []).say).toContain('switch');
    expect(ask([user('hello')]).say).toContain('script');
  });

  test('a new message starts over', () => {
    expect(ask([user('list files'), tool('{}'), user('hold files')]).call[0]).toBe(
      'browser_create_tab'
    );
  });
});

describe('the report', () => {
  test('problems first, with their notes', () => {
    const [a, b] = steps;
    const text = renderReport({
      [a.id]: { mark: 'problem', note: 'cramped' },
      [b.id]: { mark: 'ok' },
    });
    expect(text).toContain('1 looked right, 1 had a problem');
    expect(text).toContain(`- **${a.title}**`);
    expect(text).toContain('  cramped');
    expect(text.indexOf('## Problems')).toBeLessThan(text.indexOf('## Not reached'));
  });
});

/** A control endpoint over a stand-in Freedom, and the names of its actions. */
function harness() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-'));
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
          async (...args) =>
            calls.push([name, ...args]),
      }
    ),
    variants: new Variants(),
    model: { baseUrl: 'http://127.0.0.1:2/v1' },
    stacks: {
      swarm: { ok: false, reason: 'off' },
      ipfs: { ok: false, reason: 'off' },
      radicle: { ok: false, reason: 'off' },
    },
    fixtures,
  });
  return {
    control,
    calls,
    home,
    actions: control.actionNames,
    stop: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

describe('the control endpoint', () => {
  const post = (base, name, headers, body = {}) =>
    fetch(`${base}/_ctl/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  test('answers the guide, no other fixture, keeps progress and writes the report', async () => {
    const h = harness();
    const { server, port } = await start(0, { control: h.control.handle });
    // The server routes on the Host header, which fetch does not set.
    const http = require('http');
    const call = (method, name, headers = {}, body) =>
      new Promise((resolve) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            method,
            path: `/_ctl/${name}`,
            headers: { Host: `guide.localhost:${port}`, ...headers },
          },
          (res) => {
            let text = '';
            res.on('data', (d) => (text += d));
            res.on('end', () =>
              resolve({ status: res.statusCode, body: JSON.parse(text || '{}') })
            );
          }
        );
        req.end(body && JSON.stringify(body));
      });
    const guide = { Origin: 'http://guide.localhost:1', 'X-Guide': '1' };
    expect(
      (await call('POST', 'lock', { Origin: 'http://files.localhost:1', 'X-Guide': '1' })).status
    ).toBe(403);
    expect((await call('POST', 'lock', { Origin: guide.Origin })).status).toBe(403);
    expect(h.calls).toEqual([]);
    expect((await call('POST', 'lock', guide)).status).toBe(200);
    expect(h.calls).toEqual([['lock']]);
    expect((await call('POST', 'constructor', guide)).status).toBe(404);
    expect((await call('GET', 'state')).body.stacks.swarm).toEqual({ ok: false, reason: 'off' });
    await call('POST', 'progress', guide, { 'pane-setup': { mark: 'problem', note: 'n' } });
    expect((await call('GET', 'progress')).body['pane-setup'].note).toBe('n');
    expect(fs.readFileSync(path.join(h.home, 'report.md'), 'utf8')).toContain('1 had a problem');
    // Another fixture's origin has no such endpoint.
    const other = await post(`http://127.0.0.1:${port}`, 'lock', guide);
    expect(other.status).toBe(200); // the index page, not an action
    expect(h.calls).toEqual([['lock']]);
    await new Promise((r) => server.close(r));
    h.stop();
  });
});
