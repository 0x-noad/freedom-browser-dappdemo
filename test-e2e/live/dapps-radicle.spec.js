// Live E2E: the Radicle conformance fixture (test-dapps/radicle) against the
// real native Radicle node, with the shipped provider behind the unified grant
// (FreedomBrowserDappSpec providers/radicle.md §11).
//
// The node is the isolated, pre-baked one radicle-fixtures.js builds (fresh
// identity, no peers, a two-commit fixture repo), so seeding and unseeding
// never reach the public network. The fixture is served from test-dapps/
// serve.js under the development realm (http://radicle.localhost:<port>/ is
// the dapp `dev:radicle:<port>`).
//
// Prereq: the libradicle addon (npm run radicle:download). The canopy build
// radicle-fixtures.js also looks for is not needed here.

const fs = require('fs');
const path = require('path');
const {
  test: radicleTest,
  expect,
  HAS_RADICLE_ADDON,
  RADICLE_ADDON,
} = require('../radicle-fixtures');
const { start } = require('../../test-dapps/serve');

const NODE_START_TIMEOUT_MS = 60_000;
const RUN_TIMEOUT_MS = 120_000;

const test = radicleTest.extend({
  // The baked home and settings file, plus the dev realm and the fixture server.
  radicleEnv: async ({ radicleEnv }, use) => {
    const settingsPath = path.join(radicleEnv.userDataDir, 'settings.json');
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({
        ...settings,
        dappsDeveloperRealm: true,
        startAntAtLaunch: false,
        startIpfsAtLaunch: false,
        startTorAtLaunch: false,
      })
    );
    const { server, port } = await start(0);
    await use({ ...radicleEnv, fixturesPort: port });
    server.close();
  },
});

const evalInActiveWebview = (window, snippet) =>
  window.evaluate(async (s) => {
    const wv = document.querySelector('webview:not(.hidden)');
    if (!wv || typeof wv.executeJavaScript !== 'function') return undefined;
    try {
      return await wv.executeJavaScript(s);
    } catch {
      return undefined;
    }
  }, snippet);

const READ_ROWS = `
  [...document.querySelectorAll('#results tbody tr')].map((tr) => {
    const td = tr.querySelectorAll('td');
    return { name: td[1].textContent, result: td[2].className, detail: td[3].textContent };
  })
`;
const LAST_CHECK = 'a Radicle write without radicle:signing rejects 4100';

// Approves every per-repo node prompt (seed, and the unseed of a repository
// the user seeded themself, which prompts whatever always-allow says) while
// the battery runs; returns the prompt titles seen, in order.
function approveNodePrompts(window, isDone) {
  return (async () => {
    // SPEC §6.2: an added dapp's per-call prompts are drawn on the dApps
    // pane's sheet. Recorded as `<title> — <what it wants> — <its body>`,
    // the body with what its (i) buttons open.
    const facts = window.locator('[data-test="dapp-percall-facts"]');
    const text = async (selector) =>
      (
        (await window
          .locator(selector)
          .textContent()
          .catch(() => '')) || ''
      )
        .trim()
        .replace(/\s+/g, ' ');
    const titles = [];
    while (!isDone()) {
      if (await facts.isVisible().catch(() => false)) {
        titles.push(
          `${await text('#dapp-sheet-title')} — ${await text('[data-test="dapp-sheet-sub"]')} — ${await text('#dapp-sheet-body')}`
        );
        await window
          .locator('#dapp-sheet-approve')
          .click({ timeout: 5_000 })
          .catch(() => {});
        await window.waitForTimeout(700);
      } else {
        await window.waitForTimeout(200);
      }
    }
    return titles;
  })();
}

test.describe('live window.dapp with the Radicle provider', () => {
  test.skip(
    !HAS_RADICLE_ADDON,
    `Radicle E2E needs the addon at ${RADICLE_ADDON}. Run \`npm run radicle:download\`.`
  );

  test('dev:radicle: unified sheet, seed and unseed the isolated fixture repo, identity', async ({
    electronApp,
    window,
    radicleEnv,
  }, testInfo) => {
    const { rid, fixturesPort } = radicleEnv;
    const pageFor = async (suffix) => {
      await expect
        .poll(() => electronApp.windows().some((w) => w.url().includes(suffix)), {
          timeout: 15_000,
        })
        .toBe(true);
      const page = electronApp.windows().find((w) => w.url().includes(suffix));
      await page.waitForLoadState('domcontentloaded');
      return page;
    };
    const go = async (target) => {
      const input = window.locator('[data-test="address-input"]');
      await input.click();
      await input.fill(target);
      await input.press('Enter');
    };

    await expect
      .poll(async () => (await window.evaluate(() => window.radicle.getStatus())).status, {
        message: 'radicle node should reach running',
        timeout: NODE_START_TIMEOUT_MS,
        intervals: [1_000, 2_000],
      })
      .toBe('running');

    const url = `http://radicle.localhost:${fixturesPort}/`;
    const input = window.locator('[data-test="address-input"]');
    await input.click();
    await input.fill(url);
    await input.press('Enter');
    await expect
      .poll(
        () => evalInActiveWebview(window, 'document.querySelector("#detect")?.textContent || ""'),
        { message: 'Waiting for the fixture page to render', timeout: 30_000 }
      )
      .toContain('window.dapp and window.radicle present');

    // Request: the unified sheet carries the two Radicle rows; no shipped prompt.
    await evalInActiveWebview(window, 'document.querySelector("#connect").click(); "clicked"');
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
    await expect(window.locator('#dapp-sheet-body .dapps-perm[data-id^="radicle:"]')).toHaveCount(
      2
    );
    // Both rows are tagged Radicle and carry one toggle, on: no always-allow
    // on a sheet. The signing row's (i) says what is done in the user's name
    // and that writes cannot be recalled (the registry's mandatory
    // disclosure, as agreed with the mocks).
    for (const id of ['radicle:node', 'radicle:signing']) {
      const row = window.locator(`.dapps-perm[data-id="${id}"]`);
      await expect(row.locator('.dapps-provider')).toHaveText('Radicle');
      await expect(row.locator('input')).toHaveCount(1);
      await expect(row.locator('input[data-role="grant"]')).toBeChecked();
    }
    await expect(
      window.locator('.dapps-perm[data-id="radicle:signing"] .dapps-note')
    ).toHaveText(
      'Allows this dApp to see your Radicle identity, and to create or update issues and comments signed with it.'
    );
    await window.locator('#dapp-sheet-approve').click();
    await expect
      .poll(() => evalInActiveWebview(window, READ_ROWS), { timeout: 15_000 })
      .toMatchObject([{ result: 'pass' }]);
    await expect(window.locator('#sidebar-radicle-consent')).toBeHidden();

    // Run against the baked repo; approve the per-repo prompts as they come.
    await evalInActiveWebview(
      window,
      `document.querySelector("#rid").value = ${JSON.stringify(rid)}; document.querySelector("#run").click(); "clicked"`
    );
    let finished = false;
    const prompts = approveNodePrompts(window, () => finished);
    try {
      await expect
        .poll(
          async () => {
            const rows = (await evalInActiveWebview(window, READ_ROWS)) || [];
            return rows.some((r) => r.name.startsWith(LAST_CHECK));
          },
          { message: 'Waiting for the fixture battery to finish', timeout: RUN_TIMEOUT_MS }
        )
        .toBe(true);
    } finally {
      finished = true;
    }
    const seen = await prompts;
    const rows = await evalInActiveWebview(window, READ_ROWS);
    testInfo.annotations.push({ type: 'rows', description: JSON.stringify(rows) });
    testInfo.annotations.push({ type: 'prompts', description: JSON.stringify(seen) });
    for (const r of rows)
      console.log(`[dapps-radicle live] ${r.result.padEnd(4)} ${r.name} — ${r.detail}`);
    for (const p of seen) console.log(`[dapps-radicle live] prompt: ${p}`);

    expect(rows.filter((r) => r.result === 'fail')).toEqual([]);
    const byName = (prefix) => rows.find((r) => r.name.startsWith(prefix));
    for (const prefix of [
      'dapp_getProviders lists radicle',
      'radicle_getCapabilities',
      'radicle_listSeededRepos',
      'radicle_getIdentity',
      'radicle_sync of an unseeded RID',
      'radicle_seed the entered RID',
      'radicle_getSeedStatus',
      'radicle_unseed the entered RID',
    ]) {
      expect(byName(prefix), prefix).toMatchObject({ result: 'pass' });
    }
    expect(byName('radicle_requestAccess resolves at once')).not.toMatchObject({ result: 'fail' });
    // The fixture repo was imported by this identity, so its unseed prompted
    // as one the dapp did not seed (providers/radicle.md §3).
    // Such a prompt offers no Auto-approve (providers/radicle.md §3).
    const byHand = seen.find(
      (p) => /unseed a repository/i.test(p) && /did not seed this repository/i.test(p)
    );
    expect(byHand).toBeTruthy();
    expect(byHand).not.toMatch(/Auto-approve/);

    // Signed write: radicle:signing is held per call (always-allow off), so
    // the write prompts with its content, lands on the isolated node, and
    // reads back through the rad: scheme.
    const before = rows.length;
    let writeDone = false;
    const writePrompts = approveNodePrompts(window, () => writeDone);
    try {
      await evalInActiveWebview(window, 'document.querySelector("#write").click(); "clicked"');
      await expect
        .poll(async () => ((await evalInActiveWebview(window, READ_ROWS)) || []).length, {
          message: 'Waiting for the write check to settle',
          timeout: 60_000,
        })
        .toBe(before + 3);
    } finally {
      writeDone = true;
    }
    const writeSeen = await writePrompts;
    const writeRows = (await evalInActiveWebview(window, READ_ROWS)).slice(before);
    const writeRow = writeRows[0];
    for (const r of writeRows.slice(1))
      console.log(`[dapps-radicle live] ${r.result.padEnd(4)} ${r.name} — ${r.detail}`);
    console.log(
      `[dapps-radicle live] ${writeRow.result.padEnd(4)} ${writeRow.name} — ${writeRow.detail}`
    );
    for (const p of writeSeen) console.log(`[dapps-radicle live] prompt: ${p}`);
    expect(writeRow).toMatchObject({ result: 'pass' });
    expect(writeRow.detail).toMatch(/^issue id=[0-9a-f]{40}$/);
    // Three signed writes, three prompts: the issue, the comment, the state change.
    expect(writeSeen).toHaveLength(3);
    expect(writeSeen[0]).toMatch(/^Confirm issue — wants to open an issue as you… — /);
    expect(writeSeen[0]).toMatch(/TitleFreedomBrowserDappSpec conformance check/);
    expect(writeSeen[0]).toMatch(/ActionOpen an issueiOpens an issue on the repository, signed with your Radicle identity\. It can’t be recalled once announced\./);
    expect(writeSeen[1]).toMatch(/^Confirm comment — wants to comment as you… — /);
    expect(writeSeen[2]).toMatch(/^Confirm change — wants to change an issue as you… — /);
    expect(writeRows[1]).toMatchObject({ result: 'pass' });
    expect(writeRows[2]).toMatchObject({ result: 'pass' });
    expect(writeRows[2].detail).toBe('state=closed');

    const issueId = writeRow.detail.slice('issue id='.length);
    // rid is already `rad:z…`; the scheme's URN form is rad:<rid-without-prefix>/<path>.
    const issues = await evalInActiveWebview(
      window,
      `fetch("rad:${rid.replace(/^rad:/, '')}/issues").then((r) => r.text())`
    );
    testInfo.annotations.push({ type: 'issues', description: String(issues).slice(0, 2000) });
    expect(String(issues)).toContain(issueId);
    expect(String(issues)).toContain('FreedomBrowserDappSpec conformance check');

    // The details page (providers/radicle.md §9.2). The run unseeded the
    // fixture repo, which the identity had seeded itself, so nothing is
    // listed under the dapp yet; the header links `source` to the repo page.
    const key = `dev:radicle:${fixturesPort}`;
    await go(`freedom://dapps/${encodeURIComponent(key)}`);
    const details = await pageFor('/pages/dapps.html');
    await expect(details.locator('#d-key')).toHaveText(key);
    // The About tile cuts a long reference short and keeps it whole in the title.
    const sourceLink = details.locator(
      '[data-test="dapp-section-about"] a[title="rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5"]'
    );
    await expect(sourceLink).toHaveCount(1);
    await expect(details.locator('[data-test="radicle-seed"]')).toHaveCount(0);

    // Seeding it again from the dapp, now that nobody seeds it, records it for
    // the dapp: listed with Unseed. The per-repo prompt is approved as it comes.
    await go(url);
    await expect
      .poll(
        () => evalInActiveWebview(window, 'document.querySelector("#detect")?.textContent || ""'),
        {
          timeout: 30_000,
        }
      )
      .toMatch(/window\.dapp and window\.radicle present/);
    let seedDone = false;
    const seedPrompts = approveNodePrompts(window, () => seedDone);
    try {
      const seeded = await evalInActiveWebview(
        window,
        `window.radicle.seed({ rid: ${JSON.stringify(rid)} }).then((r) => "seeded " + r.seeded, (e) => "error " + e.code)`
      );
      expect(seeded).toBe('seeded true');
    } finally {
      seedDone = true;
    }
    expect((await seedPrompts).some((p) => /seed/i.test(p))).toBe(true);
    await go(`freedom://dapps/${encodeURIComponent(key)}`);
    const details2 = await pageFor('/pages/dapps.html');
    const seedRow = details2.locator('[data-test="radicle-seed"]');
    await expect(seedRow).toHaveCount(1);
    await expect(seedRow.locator(`[title="${rid}"]`)).toHaveCount(1);
    await expect(seedRow.locator('button', { hasText: 'Unseed' })).toHaveCount(1);

    // Revoking radicle:node leaves the repository seeded; removing the dapp
    // offers to unseed it with keep selected (§8.4).
    const nodeRow = details2.locator('[data-test="cap-row-radicle:node"]');
    await nodeRow.locator('[data-test="cap-switch"]').uncheck({ force: true });
    await expect(nodeRow).toHaveAttribute('data-on', 'false');
    // Remove is asked in the pane: the seeding row is there, unticked.
    await details2.locator('[data-test="dapp-remove"]').click();
    await expect(window.locator('[data-test="dapp-remove-seeds"]')).toBeVisible();
    await expect(window.locator('[data-test="dapp-remove-seeds"]')).not.toBeChecked();
    await expect(window.locator('[data-test="dapp-remove-seeds"]')).toBeEnabled();
    await window.locator('#dapp-sheet-reject').click();
    await go(url);
    await expect
      .poll(
        () => evalInActiveWebview(window, 'document.querySelector("#detect")?.textContent || ""'),
        {
          timeout: 30_000,
        }
      )
      .toMatch(/window\.dapp and window\.radicle present/);
    const status = await evalInActiveWebview(
      window,
      `window.radicle.getSeedStatus({ rid: ${JSON.stringify(rid)} }).then((s) => s.state, (e) => "error " + e.code)`
    );
    expect(status).not.toMatch(/^error/);
    expect(status).not.toBe('unseeded');

    // Both rows revoked: requestAccess goes back to the unified sheet with the
    // two Radicle rows, never the shipped connect prompt (P33); reject is 4001.
    await go(`freedom://dapps/${encodeURIComponent(key)}`);
    const details3 = await pageFor('/pages/dapps.html');
    const signingRow = details3.locator('[data-test="cap-row-radicle:signing"]');
    await signingRow.locator('[data-test="cap-switch"]').uncheck({ force: true });
    await expect(signingRow).toHaveAttribute('data-on', 'false');
    await go(url);
    await expect
      .poll(
        () => evalInActiveWebview(window, 'document.querySelector("#detect")?.textContent || ""'),
        {
          timeout: 30_000,
        }
      )
      .toMatch(/window\.dapp and window\.radicle present/);
    await evalInActiveWebview(
      window,
      'window.__a = undefined; window.radicle.requestAccess().then(() => { window.__a = "connected"; }, (e) => { window.__a = "rejected " + e.code; }); "sent"'
    );
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10_000 });
    await expect(window.locator('#sidebar-radicle-consent')).toBeHidden();
    await expect(window.locator('#dapp-sheet-body .dapps-perm[data-id^="radicle:"]')).toHaveCount(
      2
    );
    await window.locator('#dapp-sheet-reject').click();
    await expect.poll(() => evalInActiveWebview(window, 'window.__a')).toBe('rejected 4001');
  });
});
