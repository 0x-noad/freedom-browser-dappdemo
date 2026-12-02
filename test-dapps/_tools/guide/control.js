// The guide dapp's own endpoint, /_ctl/ on guide.localhost: the state of the
// session, the person's progress (kept on disk, so it outlives the profile),
// and the few actions a page cannot take itself. Only the guide's origin may
// call it, and the Surfaces dApp's (surfaces.localhost), which may name no
// fixture but itself.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { renderReport } = require('./report');

const BODY_LIMIT = 1024 * 1024;

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > BODY_LIMIT) throw new Error('too large');
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

/** The fixtures whose pages may call the endpoint, each from its own origin. */
const CALLERS = ['guide', 'surfaces'];

function createControl(ctx) {
  const { home, profileDir, port, url, freedom, variants, model, stacks, fixtures } = ctx;
  const progressFile = path.join(home, 'progress.json');
  const reportFile = path.join(home, 'report.md');
  const identityDir = path.join(profileDir, 'identity');
  const otherIdentity = path.join(profileDir, 'identity-set-aside');

  const progress = () => {
    try {
      return JSON.parse(fs.readFileSync(progressFile, 'utf8'));
    } catch {
      return {};
    }
  };

  const control = { restarting: false, reportFile, actionNames: [], callers: CALLERS };

  /** Quits Freedom, does `between` while it is down, and opens it again on the guide, or on `label`'s page. */
  async function restart(between = () => {}, label = 'guide') {
    control.restarting = true;
    try {
      await freedom.quit();
      between();
      await freedom.start(url(label));
    } finally {
      control.restarting = false;
    }
    return 'restarted';
  }

  /** The fixture an action names, which must be one. */
  const fixture = (label) => {
    if (!fixtures().includes(label)) throw new Error(`no fixture "${label}"`);
    return label;
  };
  const keyOf = (label) => `dev:${fixture(label)}:${port}`;
  const setAside = () => {
    if (fs.existsSync(otherIdentity)) throw new Error('an identity is already set aside');
    if (!fs.existsSync(identityDir)) throw new Error('there is no identity to set aside');
    fs.renameSync(identityDir, otherIdentity);
  };
  const bringBack = () => {
    if (!fs.existsSync(otherIdentity)) throw new Error('no identity was set aside');
    fs.rmSync(identityDir, { recursive: true, force: true });
    fs.renameSync(otherIdentity, identityDir);
  };

  const actions = {
    /** Opens any address in a new tab (freedom:// pages, bzz://, ipfs://). */
    open: ({ target }) => freedom.openTab(String(target)),
    // Freedom keeps the manifest of a site that is not added for five seconds
    // (SPEC.md §4.7); answering after that, the next reload sees the new one.
    variant: async ({ label, name }) => {
      variants.set(label, name);
      await new Promise((r) => setTimeout(r, 5200));
      return variants.list()[label].current;
    },
    lock: () => freedom.lock(),
    restart: () => restart(),
    allowance: ({ label, bytes }) => freedom.setAllowance(`dev:${label}:${port}`, Number(bytes)),
    custody: async ({ label, held }) => {
      const n = await freedom.custody(url(label), Boolean(held));
      if (!n) throw new Error(`open ${label} in a tab first`);
      // The pane reads the hold when it is told something changed.
      await freedom.nudge(`dev:${label}:${port}`);
      return n;
    },
    budgets: () => freedom.resetBudgets(),
    model: () => freedom.connectModel(model.baseUrl),
    'ipns-publish': ({ which }) => {
      if (!stacks.ipfs.ok) throw new Error(stacks.ipfs.reason);
      stacks.ipfs.publish(which);
      return stacks.ipfs.version;
    },
    /** Another recovery phrase: the vault is set aside and Freedom opens without one. */
    'new-identity': () => restart(setAside),
    /** The set-aside vault comes back; the second one is dropped. */
    'old-identity': () => restart(bringBack),

    // -- one dApp, asked from its own page (test-dapps/surfaces/) -------------
    /** What is true of the dApp now, and which manifest of it is served. */
    facts: async ({ label }) => ({
      ...(await freedom.dappFacts(url(fixture(label)), keyOf(label))),
      manifest: variants.list()[label]?.current || 'base',
      identitySetAside: fs.existsSync(otherIdentity),
    }),
    /**
     * Where every button of that page starts from: its own manifest served,
     * no hold, no budget spent, and the dApp `added`, `not-added` or as it
     * was (`keep`); see Freedom#readyDapp.
     */
    ready: ({ label, want = 'keep' }) => {
      if (!['added', 'not-added', 'keep'].includes(want)) throw new Error(`no state "${want}"`);
      if (variants.list()[fixture(label)]) variants.set(label, 'base');
      return freedom.readyDapp(url(label), keyOf(label), want);
    },
    /**
     * Serves another manifest of the dApp, for its page to reload onto. A
     * reload checks an added dApp at once (core.js, `navigation`); for one
     * that is not added Freedom keeps the last manifest five seconds, so
     * that copy is dropped instead of waited out (Freedom#manifestChanged).
     */
    manifest: async ({ label, name }) => {
      variants.set(fixture(label), name);
      await freedom.manifestChanged(url(label), keyOf(label));
      return variants.list()[label].current;
    },
    /** Removes the dApp's record and everything kept for it, without the sheet. */
    forget: ({ label }) => freedom.readyDapp(url(fixture(label)), keyOf(label), 'not-added'),
    pause: ({ label, paused = true }) =>
      freedom.setPaused(url(fixture(label)), keyOf(label), Boolean(paused)),
    /** The Remove dApp sheet in the pane of the dApp's own tab; answers once the sheet is answered. */
    'remove-sheet': ({ label }) => freedom.removeSheet(url(fixture(label)), keyOf(label)),
    /** Presses the **dApp** label of the dApp's tab: the notice that waits opens, or a sheet left with Back comes back. */
    review: ({ label }) =>
      freedom.pressInWindow(
        url(fixture(label)),
        '#dapp-indicator',
        "['update-waiting', 'key-change', 'error-reading', 'action-required'].includes(el.dataset.state)"
      ),
    /** Opens the sidebar on its dApps tab, as a press of the **dApp** label does: Freedom starts with it closed. */
    'show-pane': ({ label }) => freedom.pressInWindow(url(fixture(label)), '#dapp-indicator'),
    /** Presses Back on the sheet the dApp's tab shows: the request waits, the banner says so. */
    'sheet-back': ({ label }) =>
      freedom.pressInWindow(
        url(fixture(label)),
        '#dapp-sheet-back',
        "!document.getElementById('sidebar-dapp-sheet').classList.contains('hidden')"
      ),
    'provider-down': ({ label, on = true }) => freedom.providerDown(keyOf(label), Boolean(on)),
    /**
     * Restarts Freedom onto the dApp's own page: sealed, so the pane is
     * Locked until the first unlock. `identity: 'aside'` sets the vault
     * aside while it is down (Identity needed), `'back'` brings it back.
     */
    'restart-here': ({ label, identity = null }) => {
      if (![null, 'aside', 'back'].includes(identity)) throw new Error(`no "${identity}"`);
      const between = { aside: setAside, back: bringBack }[identity] || (() => {});
      return restart(between, fixture(label));
    },
  };

  control.actionNames = Object.keys(actions);

  const state = () => ({
    port,
    fixtures: fixtures(),
    variants: variants.list(),
    model: model.baseUrl,
    reportFile,
    identitySetAside: fs.existsSync(otherIdentity),
    stacks: Object.fromEntries(
      Object.entries(stacks).map(([k, s]) => [
        k,
        s.ok
          ? {
              ok: true,
              refs: s.refs,
              base: s.base,
              bumped: s.bumped,
              name: s.name,
              version: s.version,
              rid: s.rid,
            }
          : { ok: false, reason: s.reason },
      ])
    ),
  });

  control.handle = async (req, res, name) => {
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === 'GET' && name === 'state') return answer(200, state());
      if (req.method === 'GET' && name === 'progress') return answer(200, progress());
      if (req.method !== 'POST') return answer(405, { error: 'POST only' });
      // A page of another origin cannot send this header without a preflight,
      // which nothing here answers.
      const caller = CALLERS.find((c) => req.headers.origin === new URL(url(c)).origin);
      if (!caller || req.headers['x-guide'] !== '1')
        return answer(403, { error: 'only the guide may ask' });
      const body = await readJson(req);
      // The guide acts on every fixture; another caller on itself alone.
      if (caller !== 'guide' && (name === 'progress' || (body.label ?? caller) !== caller))
        return answer(403, { error: `${caller} may act on itself only` });
      if (name === 'progress') {
        fs.writeFileSync(progressFile, JSON.stringify(body, null, 2));
        fs.writeFileSync(reportFile, renderReport(body));
        return answer(200, { ok: true });
      }
      if (!Object.hasOwn(actions, name)) return answer(404, { error: `no action ${name}` });
      return answer(200, { ok: true, result: await actions[name](body) });
    } catch (err) {
      // An error thrown inside Freedom arrives as its description, "Error: …".
      return answer(500, { error: err.message.split('\n')[0].replace(/^Error: /, '') });
    }
  };
  return control;
}

module.exports = { createControl, CALLERS };
