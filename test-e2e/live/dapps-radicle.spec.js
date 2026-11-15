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
    const consent = window.locator('#sidebar-radicle-consent');
    const titles = [];
    while (!isDone()) {
      if (await consent.isVisible().catch(() => false)) {
        const title =
          (await window
            .locator('#radicle-consent-title')
            .textContent()
            .catch(() => '')) || '';
        const wants =
          (await window
            .locator('#radicle-consent-wants')
            .textContent()
            .catch(() => '')) || '';
        const allows =
          (await window
            .locator('#radicle-consent-allows')
            .textContent()
            .catch(() => '')) || '';
        titles.push(`${title.trim()} — ${wants.trim()} — ${allows.trim().replace(/\s+/g, ' ')}`);
        await window
          .locator('#radicle-consent-approve')
          .click()
          .catch(() => {});
        await window.waitForTimeout(300);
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
    window,
    radicleEnv,
  }, testInfo) => {
    const { rid, fixturesPort } = radicleEnv;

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
    await expect(
      window.locator('#dapp-sheet-rows .dapps-sheet-row[data-id^="radicle:"]')
    ).toHaveCount(2);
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
    // as user-seeded (providers/radicle.md §3).
    expect(seen.some((p) => /stop seeding/i.test(p) && /seeded this yourself/i.test(p))).toBe(true);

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
        .toBe(before + 1);
    } finally {
      writeDone = true;
    }
    const writeSeen = await writePrompts;
    const writeRow = (await evalInActiveWebview(window, READ_ROWS))[before];
    console.log(
      `[dapps-radicle live] ${writeRow.result.padEnd(4)} ${writeRow.name} — ${writeRow.detail}`
    );
    for (const p of writeSeen) console.log(`[dapps-radicle live] prompt: ${p}`);
    expect(writeRow).toMatchObject({ result: 'pass' });
    expect(writeRow.detail).toMatch(/^issue id=[0-9a-f]{40}$/);
    expect(writeSeen).toHaveLength(1);
    expect(writeSeen[0]).toMatch(/Open this issue as you\?/);
    expect(writeSeen[0]).toMatch(/Title: FreedomBrowserDappSpec conformance check/);

    const issueId = writeRow.detail.slice('issue id='.length);
    // rid is already `rad:z…`; the scheme's URN form is rad:<rid-without-prefix>/<path>.
    const issues = await evalInActiveWebview(
      window,
      `fetch("rad:${rid.replace(/^rad:/, '')}/issues").then((r) => r.text())`
    );
    testInfo.annotations.push({ type: 'issues', description: String(issues).slice(0, 2000) });
    expect(String(issues)).toContain(issueId);
    expect(String(issues)).toContain('FreedomBrowserDappSpec conformance check');
  });
});
