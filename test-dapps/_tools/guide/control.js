// The guide dapp's own endpoint, /_ctl/ on guide.localhost: the state of the
// session, the person's progress (kept on disk, so it outlives the profile),
// and the few actions a page cannot take itself. Only the guide's origin may
// call it.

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

  const control = { restarting: false, reportFile, actionNames: [] };

  /** Quits Freedom, does `between` while it is down, and opens it again on the guide. */
  async function restart(between = () => {}) {
    control.restarting = true;
    try {
      await freedom.quit();
      between();
      await freedom.start(url('guide'));
    } finally {
      control.restarting = false;
    }
    return 'restarted';
  }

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
    'new-identity': () =>
      restart(() => {
        if (fs.existsSync(otherIdentity)) throw new Error('an identity is already set aside');
        fs.renameSync(identityDir, otherIdentity);
      }),
    /** The set-aside vault comes back; the second one is dropped. */
    'old-identity': () =>
      restart(() => {
        if (!fs.existsSync(otherIdentity)) throw new Error('no identity was set aside');
        fs.rmSync(identityDir, { recursive: true, force: true });
        fs.renameSync(otherIdentity, identityDir);
      }),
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
      if (req.headers.origin !== new URL(url('guide')).origin || req.headers['x-guide'] !== '1')
        return answer(403, { error: 'only the guide may ask' });
      const body = await readJson(req);
      if (name === 'progress') {
        fs.writeFileSync(progressFile, JSON.stringify(body, null, 2));
        fs.writeFileSync(reportFile, renderReport(body));
        return answer(200, { ok: true });
      }
      if (!Object.hasOwn(actions, name)) return answer(404, { error: `no action ${name}` });
      return answer(200, { ok: true, result: await actions[name](body) });
    } catch (err) {
      return answer(500, { error: err.message.split('\n')[0] });
    }
  };
  return control;
}

module.exports = { createControl };
