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
  openFolders,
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
  // The folders are there with nothing in them, and no folder of this dApp's.
  await openFolders(files);
  await expect(files.locator('[data-test="files-folder"][data-variant="private"]')).toHaveCount(0);
  await expect(
    files.locator('[data-test="files-folder"][data-folder="shared"] + [data-test="files-folder-note"]')
  ).toHaveText('No files yet');
  await expect(files.locator('#files-empty')).toBeHidden();
  await expect(files.locator('#files-table tbody tr:not([data-test="files-folder"]):not([data-test="files-folder-note"])')).toHaveCount(0);
  await expect(files.locator('[data-test="files-row"]')).toHaveCount(0);
  await expect(files.locator('[data-test="files-dev-usage"]')).toBeHidden();
});

test('the details page: keys without values, copy, delete, Export, delete all, the log without key names', async ({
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
  // No Keys fold: the keys are lines of a terminal box (the activity log's
  // box and font), in columns: name, kind, size, then [copy | delete]; its
  // last line is [delete all], in the danger colour.
  await expect(section.locator('[data-test="safe-keys-more"]')).toHaveCount(0);
  await expect(section.locator('details')).toHaveCount(0);
  const term = section.locator('[data-test="safe-term"]');
  await expect(term).toHaveClass(/dp-term/);
  await expect(term).toHaveCSS('font-family', /mono/i);
  const rows = term.locator('[data-test="safe-key"]');
  await expect(rows).toHaveCount(2);
  const cells = (n) => rows.nth(n).locator('> span');
  await expect(cells(0)).toHaveText(['a/token', 'json', '9 B', '[copy | delete]']);
  await expect(cells(1)).toHaveText(['b/raw', 'bytes', '3 B', '[copy | delete]']);
  // Each key is a bullet, and its actions sit at the terminal's right edge.
  expect(
    await cells(0)
      .first()
      .evaluate((n) => getComputedStyle(n, '::before').content)
  ).toContain('\u2022');
  const edges = await rows.nth(0).evaluate((row) => {
    const acts = row.querySelector('.dp-tacts').getBoundingClientRect();
    const grid = row.parentElement.getBoundingClientRect();
    return Math.round(grid.right - acts.right);
  });
  expect(edges).toBeLessThanOrEqual(1);
  await expect(cells(0).first()).toBeVisible();
  // The columns line up from one key to the next.
  const lefts = (n) => cells(n).evaluateAll((spans) => spans.map((x) => Math.round(x.getBoundingClientRect().left)));
  expect(await lefts(0)).toEqual(await lefts(1));
  for (const word of ['safe-copy', 'safe-delete'])
    await expect(rows.nth(0).locator(`[data-test="${word}"]`)).toHaveCSS('text-decoration-line', 'underline');
  // Delete all is a button beside Export, not a line of the terminal.
  const all = section.locator('[data-test="safe-delete-all"]');
  await expect(term.locator('[data-test="safe-delete-all"]')).toHaveCount(0);
  await expect(all).toHaveText('Delete');
  await expect(all).toHaveAttribute('aria-label', 'Delete all');
  expect(
    await section.evaluate((sec) => {
      const exp = sec.querySelector('[data-test="safe-export"]').getBoundingClientRect();
      const del = sec.querySelector('[data-test="safe-delete-all"]').getBoundingClientRect();
      return exp.right <= del.left && Math.abs(exp.top - del.top) < 2;
    })
  ).toBe(true);
  const danger = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--danger)';
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(all).toHaveCSS('color', danger);
  await expect(page.locator('body')).not.toContainText('hunter2');
  // copy: main writes the value to the clipboard (stubbed here, so the host's
  // own clipboard is left alone) and answers the page its kind and size; the
  // word says "copied" for a moment and no value is ever on the page.
  await electronApp.evaluate(({ clipboard }) => {
    globalThis.__safeCopied = [];
    clipboard.writeText = async (text) => {
      globalThis.__safeCopied.push(text);
    };
  });
  const copiedTexts = () => electronApp.evaluate(() => globalThis.__safeCopied);
  const answers = await page.evaluate(async (k) => [
    await window.freedomAPI.safeCopy(k, 'a/token'),
    await window.freedomAPI.safeCopy(k, 'nothing'),
  ], `dev:safe:${port}`);
  expect(answers).toEqual([
    { ok: true, kind: 'json', size: 9 },
    { ok: false, missing: true },
  ]);
  const copy = (n) => rows.nth(n).locator('[data-test="safe-copy"]');
  await copy(1).click();
  await expect(copy(1)).toHaveText('copied');
  await expect(copy(1)).toHaveText('copy', { timeout: 5000 });
  await copy(0).click();
  await expect(copy(0)).toHaveText('copied');
  expect(await copiedTexts()).toEqual(['hunter2', 'AQID', 'hunter2']);
  await expect(page.locator('body')).not.toContainText('hunter2');
  await expect(page.locator('body')).not.toContainText('AQID');
  // A dApp's own page has no way to the channel: the preload's guard refuses
  // it there, and main's sender policy refuses the page's own webContents.
  expect(
    await evalInGuest(
      window,
      url,
      `(typeof freedomAPI === "undefined" || typeof freedomAPI.safeCopy !== "function")
        ? "absent"
        : Promise.resolve()
            .then(() => freedomAPI.safeCopy(${JSON.stringify(`dev:safe:${port}`)}, "a/token"))
            .then((r) => "answered " + JSON.stringify(r), () => "refused")`
    )
  ).toMatch(/^(absent|refused)$/);
  expect(
    await electronApp.evaluate(({ webContents }, u) => {
      const req = process.mainModule.require;
      const { isSenderAllowed } = req(req('path').join(process.cwd(), 'src/main/ipc-sender-policy.js'));
      const all = webContents.getAllWebContents();
      const event = (w) => ({ sender: w, senderFrame: w.mainFrame });
      const guest = all.find((w) => w.getURL() === u);
      const details = all.find((w) => w.getURL().includes('/pages/dapps.html'));
      return {
        dapp: isSenderAllowed('dapps:safe-copy', event(guest)),
        detailsPage: isSenderAllowed('dapps:safe-copy', event(details)),
      };
    }, url)
  ).toEqual({ dapp: false, detailsPage: true });
  expect(await copiedTexts()).toEqual(['hunter2', 'AQID', 'hunter2']);
  // Its one permission, under Permissions: the Safe tag, the consent string, a switch, on, and no Auto-approve.
  const perm = page.locator('[data-test="cap-row-safe:store"]');
  await expect(perm.locator('.dp-ptag')).toHaveText('Safe');
  // The row's text, then its (i).
  await expect(perm.locator('td.t')).toHaveText('Store private data for this dAppi');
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

  // delete on a key's line asks first (providers/safe.md §9.2); Cancel keeps the value.
  const asked = page.waitForEvent('dialog');
  const clicking = rows.nth(0).locator('[data-test="safe-delete"]').click();
  const dialog = await asked;
  expect(dialog.message()).toBe('Delete a/token? This cannot be undone.');
  await dialog.dismiss();
  await clicking;
  await expect(rows).toHaveCount(2);
  // Confirmed: the dapp hears of it.
  page.once('dialog', (d) => d.accept());
  await rows.nth(0).locator('[data-test="safe-delete"]').click();
  await expect(rows).toHaveCount(1);
  await expect(cells(0).first()).toHaveText('b/raw');
  await expect
    .poll(() => evalInGuest(window, url, 'window.__ev'))
    .toEqual(['set a/token', 'deleted a/token']);

  // The provider's one permission switched off: the tile stays for its data,
  // greyed (the tag, the figure and the terminal's text muted), and what it
  // offers still works. Switched on again it is as it was.
  const tag = section.locator('.dp-card-h .dp-ptag');
  const inkOf = (loc) => loc.evaluate((n) => getComputedStyle(n).color);
  const lit = { tag: await inkOf(tag), figure: await inkOf(section.locator('[data-test="safe-usage"]')) };
  await expect(section).toHaveAttribute('data-active', 'true');
  await perm.locator('[data-test="cap-switch"]').uncheck({ force: true });
  await expect(perm).toHaveAttribute('data-on', 'false');
  await expect(section).toHaveAttribute('data-active', 'false');
  await expect(section).toHaveClass(/idle/);
  expect(await inkOf(tag)).not.toBe(lit.tag);
  expect(await inkOf(section.locator('[data-test="safe-usage"]'))).not.toBe(lit.figure);
  await expect(rows).toHaveCount(1);
  await expect(section.locator('[data-test="safe-export"]')).toBeEnabled();
  await copy(0).click();
  await expect(copy(0)).toHaveText('copied');
  expect((await copiedTexts()).at(-1)).toBe('AQID');
  // About is never greyed.
  await expect(page.locator('[data-test="dapp-section-about"]')).not.toHaveClass(/idle/);
  await perm.locator('[data-test="cap-switch"]').check({ force: true });
  await expect(perm).toHaveAttribute('data-on', 'true');
  await expect(section).toHaveAttribute('data-active', 'true');
  await expect(section).not.toHaveClass(/idle/);
  expect(await inkOf(tag)).toBe(lit.tag);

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
  await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText('wants to read its Safe…');
  await expect(window.locator('[data-test="dapp-agent-line"]')).toHaveText(
    '*with Freedom Agent in control'
  );
  await expect(window.locator('[data-test="dapp-custody-read"] .dapps-kv-row')).toHaveText([
    'ProviderSafe',
    /^ActionRead valuesi\*with Freedom Agent in control/,
  ]);
  // The warning, a sentence a line; how long the answer holds, behind the (i).
  await expect(window.locator('[data-test="dapp-custody-warning"] .dapps-warn-line')).toHaveText([
    'If a dApp reads and displays data from its Safe while the tab is under Freedom Agent control, Freedom Agent may be able to view the data.',
    'If this dApp displays sensitive data on-screen, it is recommended that you reject this request.',
  ]);
  await window.locator('[data-test="dapp-custody-read"] .dapps-info').click();
  await expect(window.locator('#dapp-sheet-body .dapps-note-inline:visible')).toHaveText(
    'If granted, reads are allowed until this page is closed or Freedom Agent lets go of the tab.'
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
    /^ActionWrite a valuei\*with Freedom Agent in control/,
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
  await expect(window.locator('[data-test="dapp-agent-line"]')).toHaveText(
    '*with Freedom Agent in control'
  );
  const facts = window.locator('[data-test="dapp-custody-write"]');
  await expect(facts.locator('.dapps-kv-row')).toHaveText([
    'ProviderFiles',
    'ActionWrite a file*with Freedom Agent in control',
    'Filenote.txt',
    'Typetext/plain',
    'Size20 B',
    'Visibilityprivate',
    /^Auto-approvei.*Allows this dApp to add files without asking while Freedom Agent is in control\. Turn it off in this dApp’s settings\.$/,
  ]);
  const auto = window.locator('[data-test="dapp-custody-auto"]');
  await expect(auto).not.toBeChecked();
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
  // A write onto a name the dApp already has says what it replaces, after File.
  await call(
    window,
    url,
    'window.dapp.files.write({ name: "note.txt", data: "other words", type: "text/plain" }).then((r) => r.name)'
  );
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(facts.locator('.dapps-kv-row')).toHaveText([
    'ProviderFiles',
    'ActionWrite a file*with Freedom Agent in control',
    'Filenote.txt',
    'ReplacesExisting file (20 B)',
    'Typetext/plain',
    'Size11 B',
    // It names no mark, so the file keeps the one it has.
    'Visibilityprivate',
    /^Auto-approvei/,
  ]);
  await expect(window.locator('[data-test="dapp-custody-replaces"]')).toHaveCount(1);
  await window.locator('#dapp-sheet-reject').click();
  await outcome(window, url).toEqual({ err: '4100 agent_custody' });
  await call(
    window,
    url,
    'window.dapp.files.setVisibility({ name: "note.txt", visibility: "shared" }).then((r) => r.visibility)'
  );
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(facts).toContainText('Visibilityprivate → shared');
  // Above the buttons, the blue box that says whose files these are.
  await expect(window.locator('[data-test="dapps-note-visibility-own-files"]')).toHaveText(
    'A dApp can only change the visibility of its own files.'
  );
  // Only a file write offers Auto-approve.
  await expect(auto).toHaveCount(0);
  await window.locator('#dapp-sheet-approve').click();
  await outcome(window, url).toEqual({ ok: 'shared' });

  // A rename says where the file goes: From and To.
  await call(
    window,
    url,
    'window.dapp.files.rename({ from: "note.txt", to: "renamed.txt" }).then((r) => r.name)'
  );
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Rename a file');
  await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText(
    'wants to rename one of its files…'
  );
  await expect(facts.locator('.dapps-kv-row')).toHaveText([
    'ProviderFiles',
    'ActionRename a file*with Freedom Agent in control',
    'Fromnote.txt',
    'Torenamed.txt',
  ]);
  await window.locator('#dapp-sheet-approve').click();
  await outcome(window, url).toEqual({ ok: 'renamed.txt' });

  // Allow with Auto-approve on: kept for the dApp, and its next write is not asked.
  await call(window, url, write);
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await auto.check({ force: true });
  await window.locator('#dapp-sheet-approve').click();
  await outcome(window, url).toEqual({ ok: 'note.txt' });
  await call(window, url, write);
  await outcome(window, url).toEqual({ ok: 'note.txt' });
  await expect(sheet).toBeHidden();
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
  // The visit is split where the Agent's hold began (SPEC §6.12): the calls
  // answered on the tab it held are a visit of the Agent's, the newest, and
  // the write before it stays in the user's.
  const visits = page.locator('[data-test="dapp-visit"]');
  await expect(visits).toHaveCount(2);
  await expect(visits.locator('.dlog-actor')).toHaveText(['Agent', 'User']);
  await expect(visits.first()).toHaveAttribute('data-actor', 'agent');
  await expect(visits.nth(1)).toHaveAttribute('data-actor', 'user');
  await expect(visits.locator('.dlog-label').first()).toHaveText('Visit');
  // The refusals are in the Agent's visit, as a declined prompt is.
  await visits.first().locator('button').click();
  await expect(visits.first()).toContainText(/safe_set\s+refused \(Agent tab\)/);
  await expect(visits.nth(1)).not.toContainText('refused');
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
