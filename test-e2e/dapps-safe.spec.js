// The Safe provider and the Agent-custody prompts in the app: the spec's own
// fixture (test-dapps/safe) with its slow checks, the details page's Safe
// section (providers/safe.md §9.2), and SPEC.md §9.2 on a tab Freedom Agent
// holds: the sheets, their words, and what each answer does.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const {
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
  addDapp,
  resetBudgets,
  READ_ROWS,
} = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const STORE = [{ id: 'safe:store' }];

async function runButton(electronApp, window, url, id, lastRow) {
  await evalInGuest(window, url, `document.querySelector("#${id}").click(); "clicked"`);
  let rows = [];
  await expect
    .poll(
      async () => {
        await resetBudgets(electronApp);
        rows = (await evalInGuest(window, url, READ_ROWS)) || [];
        return rows.some((r) => r.name.startsWith(lastRow) && r.result);
      },
      { timeout: 120000 }
    )
    .toBe(true);
  return rows;
}

/** What Freedom Agent taking or releasing the tab does in the main process. */
function agentHolds(electronApp, url, held) {
  return electronApp.evaluate(
    ({ webContents }, { u, on }) => {
      const req = process.mainModule.require;
      const custody = req(req('path').join(process.cwd(), 'src/main/wallet/agent-tab-custody.js'));
      custody.setAgentPageCustody(
        webContents.getAllWebContents().find((w) => w.getURL() === u),
        on
      );
    },
    { u: url, on: held }
  );
}

/** Sends a call and leaves its outcome on the page. */
const call = (window, url, code) =>
  evalInGuest(
    window,
    url,
    `window.__r = undefined; (${code}).then((v) => { window.__r = { ok: v === undefined ? null : v }; }, (e) => { window.__r = { err: e.code + " " + (e.data && e.data.reason) }; }); "sent"`
  );
const outcome = (window, url) => expect.poll(() => evalInGuest(window, url, 'window.__r'));

test('the Safe fixture: every check, then the limits', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(240000);
  await allowRealHttp(electronApp);
  const url = `http://safe.localhost:${port}/`;
  // Without a grant: the public tier and the refusal.
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  const before = await runButton(electronApp, window, url, 'run', '(everything else');
  expect(before.filter((r) => r.result === 'fail')).toEqual([]);
  await addDapp(electronApp, window, url, STORE);
  const rows = await runButton(electronApp, window, url, 'run', 'a capability not in the manifest');
  const slow = await runButton(electronApp, window, url, 'slow', 'the 64 MB total');
  fs.writeFileSync(
    testInfo.outputPath('safe-fixture-results.txt'),
    [...rows, ...slow].map((r) => `${r.result} | ${r.name} | ${r.detail}`).join('\n')
  );
  expect([...rows, ...slow].filter((r) => r.result !== 'pass')).toEqual([]);
  expect(rows.length).toBeGreaterThanOrEqual(19);
  expect(slow).toHaveLength(3);
  // Nothing of it is in the explorer (providers/safe.md §9.3).
  await evalInGuest(window, url, 'window.dapp.safe.set({ key: "kept", value: 1 })');
  await navigate(window, 'freedom://files');
  const files = await pageFor(electronApp, '/pages/files.html');
  await expect(files.locator('#files-empty')).toBeVisible();
  await expect(files.locator('[data-test="files-row"]')).toHaveCount(0);
  await expect(files.locator('[data-test="files-dev-usage"]')).toBeHidden();
});

test('the details page: keys without values, Delete, Export, Delete all, the log without key names', async ({
  electronApp,
  window,
}) => {
  await allowRealHttp(electronApp);
  const url = `http://safe.localhost:${port}/`;
  await addDapp(electronApp, window, url, STORE);
  await evalInGuest(
    window,
    url,
    'window.__ev = []; window.dapp.on("safe:changed", (e) => window.__ev.push(e.change + " " + e.key)); window.dapp.safe.subscribe({ prefix: "a" }).then(() => Promise.all([window.dapp.safe.set({ key: "a/token", value: "hunter2" }), window.dapp.safe.set({ key: "b/raw", value: new Uint8Array([1, 2, 3]) })]))'
  );
  await navigate(window, `freedom://dapps/${encodeURIComponent(`dev:safe:${port}`)}`);
  const page = await pageFor(electronApp, '/pages/dapps.html');
  const section = page.locator('[data-test="dapp-section-safe"]');
  // The Safe tile: the bytes used and the key count, of 64 MB and 1000 keys.
  await expect(section.locator('.dp-ptag')).toHaveText('Safe');
  await expect(section.locator('[data-test="safe-usage"]')).toHaveText('12 B 2 keys');
  await expect(section.locator('[data-test="safe-usage"]')).toHaveAttribute(
    'title',
    '12 B of 64 MB · 2 of 1000 keys'
  );
  // The keys are folded under **Keys**.
  const rows = section.locator('[data-test="safe-keys"] tbody tr');
  await expect(rows.first()).toBeHidden();
  await section.locator('[data-test="safe-keys-more"] summary').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toBeVisible();
  await expect(rows.nth(0)).toContainText('a/token');
  await expect(rows.nth(0)).toContainText('json');
  await expect(rows.nth(1)).toContainText('bytes');
  await expect(page.locator('body')).not.toContainText('hunter2');
  // Its one permission, under Permissions: the Safe tag, the consent string, a switch, on, and no Auto-approve.
  const perm = page.locator('[data-test="cap-row-safe:store"]');
  await expect(perm.locator('.dp-ptag')).toHaveText('Safe');
  await expect(perm.locator('td.t')).toHaveText('Store private data for this dApp');
  await expect(perm.locator('[data-test="cap-switch"]')).toBeChecked();
  await expect(perm.locator('[data-test="cap-auto"]')).toHaveCount(0);
  await expect(page.locator('#d-activity')).toContainText('safe_set');
  await expect(page.locator('#d-activity')).not.toContainText('a/token');

  // Export: one file per key and an index.json, in a folder of its own.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-export-'));
  await electronApp.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, out);
  await section.locator('[data-test="safe-export"]').click();
  const exported = () => fs.readdirSync(out).flatMap((d) => fs.readdirSync(path.join(out, d)).sort());
  await expect.poll(exported).toEqual(['a_token.json', 'b_raw', 'index.json']);
  const dir = path.join(out, fs.readdirSync(out)[0]);
  expect(fs.readFileSync(path.join(dir, 'a_token.json'), 'utf8')).toBe('"hunter2"');
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))['b_raw']).toMatchObject({
    key: 'b/raw',
    kind: 'bytes',
    size: 3,
  });
  fs.rmSync(out, { recursive: true, force: true });

  // Delete one: the dapp hears of it.
  await rows.nth(0).locator('button', { hasText: 'Delete' }).click();
  await expect(rows).toHaveCount(1);
  await expect
    .poll(() => evalInGuest(window, url, 'window.__ev'))
    .toEqual(['set a/token', 'deleted a/token']);
  await page.evaluate(() => {
    window.confirm = () => true;
  });
  await section.locator('[data-test="safe-delete-all"]').click();
  await expect(section.locator('[data-test="safe-usage"]')).toHaveText('0 B 0 keys');
  // The pane's figure follows (SPEC §10.2).
  await expect(window.locator('#dapps-summary-grid')).toContainText('Safe storage0 B');
});

test('on a tab Freedom Agent holds: safe reads ask once, safe writes show no key, the answers hold', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://safe.localhost:${port}/`;
  await addDapp(electronApp, window, url, STORE);
  await evalInGuest(window, url, 'window.dapp.safe.set({ key: "secret-key", value: "v" })');
  await agentHolds(electronApp, url, true);
  const sheet = window.locator('#sidebar-dapp-sheet');
  const get = 'window.dapp.safe.get({ key: "secret-key" }).then((r) => r.value)';

  await call(window, url, get);
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#dapp-sheet-name')).toHaveText('Safe check');
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Safe read');
  await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText('wants to read its Safe');
  await expect(window.locator('[data-test="dapp-sheet-agent"]')).toHaveText('Agent in control');
  await expect(window.locator('[data-test="dapp-custody-read"] .dapps-kv-row')).toHaveText([
    'ProviderSafe',
    'ActionRead valuesi',
  ]);
  // The warning, a sentence a line; how long the answer holds, behind the (i).
  await expect(window.locator('[data-test="dapp-custody-warning"] .dapps-warn-line')).toHaveText([
    'If a dApp reads and displays data from its Safe while the tab is under Freedom Agent control, Freedom Agent may be able to view the data.',
    'If this dApp displays sensitive data on-screen, it is recommended that you reject this request.',
  ]);
  await window.locator('[data-test="dapp-custody-read"] .dapps-info').click();
  await expect(window.locator('#dapp-sheet-body .dapps-note-inline:visible')).toHaveText(
    'If granted, reads will be allowed for the full duration that Freedom Agent holds the tab.'
  );
  await expect(window.locator('#dapp-sheet-approve')).toHaveText('Allow');
  await expect(window.locator('#dapp-sheet-reject')).toHaveText('Reject');
  await window.screenshot({ path: testInfo.outputPath('custody-safe-read.png') });
  await window.locator('#dapp-sheet-reject').click();
  await outcome(window, url).toEqual({ err: '4100 agent_custody' });
  // Declined: the next read fails without asking.
  await call(window, url, 'window.dapp.safe.keys()');
  await outcome(window, url).toEqual({ err: '4100 agent_custody' });
  await expect(sheet).toBeHidden();

  // A new document asks again, and Allow lets its reads run.
  await evalInGuest(window, url, 'location.reload(); "reloading"');
  await expect
    .poll(() => evalInGuest(window, url, 'typeof window.dapp').catch(() => 'gone'))
    .toBe('object');
  await call(window, url, get);
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await window.locator('#dapp-sheet-approve').click();
  await outcome(window, url).toEqual({ ok: 'v' });
  await call(window, url, 'window.dapp.safe.keys().then((l) => l.items.length)');
  await outcome(window, url).toEqual({ ok: 1 });
  await expect(sheet).toBeHidden();

  // Each write asks, with its action and size and nothing else.
  await call(window, url, 'window.dapp.safe.set({ key: "secret-key", value: "new value" }).then((r) => r.kind)');
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Safe write');
  await expect(window.locator('[data-test="dapp-custody-write"] .dapps-kv-row')).toHaveText([
    'ProviderSafe',
    'ActionWrite a valuei',
    'Size11 B',
  ]);
  await window.locator('[data-test="dapp-custody-write"] .dapps-info').click();
  await expect(window.locator('#dapp-sheet-body .dapps-note-inline:visible')).toHaveText(
    'Freedom Agent can’t see the key or the value being written, only the size.'
  );
  await expect(sheet).not.toContainText('secret-key');
  await expect(sheet).not.toContainText('new value');
  await window.locator('#dapp-sheet-reject').click();
  await outcome(window, url).toEqual({ err: '4100 agent_custody' });
  await call(window, url, get);
  await outcome(window, url).toEqual({ ok: 'v' });

  // Released: nothing asks any more.
  await agentHolds(electronApp, url, false);
  await call(window, url, 'window.dapp.safe.set({ key: "secret-key", value: "w" }).then((r) => r.kind)');
  await outcome(window, url).toEqual({ ok: 'json' });
  await expect(sheet).toBeHidden();
});

test('on a tab Freedom Agent holds: a file write shows its content, mark and target; Allow runs that one', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }, { id: 'files:read' }]);
  await agentHolds(electronApp, url, true);
  const sheet = window.locator('#sidebar-dapp-sheet');
  const write =
    'window.dapp.files.write({ name: "note.txt", data: "what the dapp writes", type: "text/plain", visibility: "private" }).then((r) => r.name)';

  await call(window, url, write);
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Write a file');
  await expect(window.locator('[data-test="dapp-sheet-agent"]')).toHaveText('Agent in control');
  const facts = window.locator('[data-test="dapp-custody-write"]');
  await expect(facts.locator('.dapps-kv-row')).toHaveText([
    'ProviderFiles',
    'ActionWrite a file',
    'Filenote.txt',
    'Typetext/plain',
    'Size20 B',
    'Visibilityprivate',
  ]);
  await expect(window.locator('#dapp-sheet-reject')).toHaveText('Reject');
  await expect(window.locator('#dapp-sheet-approve')).toHaveText('Allow');
  await expect(window.locator('[data-test="dapp-custody-content"]')).toHaveText(
    'what the dapp writes'
  );
  await window.screenshot({ path: testInfo.outputPath('custody-write.png') });
  await window.locator('#dapp-sheet-reject').click();
  await outcome(window, url).toEqual({ err: '4100 agent_custody' });

  await call(window, url, write);
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await window.locator('#dapp-sheet-approve').click();
  await outcome(window, url).toEqual({ ok: 'note.txt' });
  // Reads are not prompted; the next write is.
  await call(window, url, 'window.dapp.files.readText({ name: "note.txt" })');
  await outcome(window, url).toEqual({ ok: 'what the dapp writes' });
  await call(
    window,
    url,
    'window.dapp.files.setVisibility({ name: "note.txt", visibility: "shared" }).then((r) => r.visibility)'
  );
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(facts).toContainText('Visibilityshared');
  await window.locator('#dapp-sheet-approve').click();
  await outcome(window, url).toEqual({ ok: 'shared' });
});

test('Allow Freedom Agent control, off: on a tab the Agent holds the dApp is refused at once, with no prompt', async ({
  electronApp,
  window,
}) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://safe.localhost:${port}/`;
  const key = `dev:safe:${port}`;
  await addDapp(electronApp, window, url, STORE);
  await evalInGuest(window, url, 'window.dapp.safe.set({ key: "k", value: "v" })');
  const sheet = window.locator('#sidebar-dapp-sheet');
  const get = 'window.dapp.safe.get({ key: "k" }).then((r) => r.value)';
  const set = 'window.dapp.safe.set({ key: "k", value: "w" }).then((r) => r.kind)';

  // The setting is a row of the details page's Settings, on by default.
  await window.locator('[data-test="new-tab-btn"]').click();
  await navigate(window, `freedom://dapps/${encodeURIComponent(key)}`);
  const page = await pageFor(electronApp, '/pages/dapps.html');
  const row = page.locator('[data-test="dapp-agent-control-row"]');
  await expect(row.locator('.dp-st')).toHaveText('Allow Freedom Agent control');
  await expect(row.locator('.dp-help')).toHaveText('Lets Freedom Agent use this dApp on tabs it holds.');
  const control = page.locator('[data-test="dapp-agent-control"]');
  await expect(control).toBeChecked();
  await control.uncheck({ force: true });
  await expect(control).not.toBeChecked();

  // Off, on a tab the Agent holds: a write and a read are refused at once and nothing is drawn.
  await agentHolds(electronApp, url, true);
  await call(window, url, set);
  await outcome(window, url).toEqual({ err: '4100 agent_custody' });
  await call(window, url, get);
  await outcome(window, url).toEqual({ err: '4100 agent_custody' });
  await expect(sheet).toBeHidden();
  // The refusals are in the dApp's activity log, as a declined prompt is.
  await expect(page.locator('[data-test="dapp-activity"]')).toContainText(/safe_set\s+refused \(Agent tab\)/);
  // The setting stays with the dApp's record.
  expect(
    await electronApp.evaluate((_e, k) => {
      const req = process.mainModule.require;
      return req(req('path').join(process.cwd(), 'src/main/dapps/dapps-store.js')).get(k).agentControl;
    }, key)
  ).toBe(false);

  // On again: the same tab prompts, as it did.
  await control.check({ force: true });
  await expect(control).toBeChecked();
  await window.locator('[data-test="tab"][data-tab-id="1"]').click();
  await call(window, url, set);
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Safe write');
  await window.locator('#dapp-sheet-approve').click();
  await outcome(window, url).toEqual({ ok: 'json' });
  await agentHolds(electronApp, url, false);
});
