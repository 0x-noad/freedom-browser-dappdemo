// Real-network E2E: window.dapp on a bzz:// origin served by the managed Ant
// (Bee-compatible) node, with the shipped Swarm provider behind the unified
// grant (FreedomBrowserDappSpec §3.2, providers/swarm.md §11).
//
// The content is test-dapps/swarm, published to Swarm from a Freedom instance
// with postage (test-dapps/README.md, "Live run"). Environment:
//
//   FREEDOM_LIVE_DAPP_BZZ   the published folder's Swarm reference (64 hex
//                           chars); default: the reference published for the
//                           suite
//
// The run starts a fresh Ant with an empty data dir, so it holds no postage
// batch: the fixture's publish, feed and GSOC checks report "skipped" and the
// read-side checks are what this spec asserts. A Bee/Ant node already serving
// on 127.0.0.1:1633 is adopted instead (live-fixtures.js seeds that decision);
// with a usable batch on it the write checks run too and are asserted to pass.

const fs = require('fs');
const path = require('path');
const { test, expect, HAS_ANT_BINARY, ANT_BINARY_PATH } = require('../live-fixtures');

const FIXTURE_REF = (process.env.FREEDOM_LIVE_DAPP_BZZ || '').trim().toLowerCase();

// Same cold-start budget as eth-sites.spec.js: a fresh light node usually
// crosses 20 peers in 30–180 s.
const PEER_TARGET = 20;
const PEER_TIMEOUT_MS = 7 * 60_000;
const NAVIGATION_TIMEOUT_MS = 120_000;
const PAGE_RENDER_TIMEOUT_MS = 180_000;
const RUN_TIMEOUT_MS = 120_000;

// Only the Swarm node is needed; IPFS, Radicle and Tor stay off.
test.use({
  seedSettings: {
    startAntAtLaunch: true,
    startIpfsAtLaunch: false,
    startRadicleAtLaunch: false,
    startTorAtLaunch: false,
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

const readPeerCount = async (locator) => {
  const raw = (await locator.textContent()) || '';
  const n = parseInt(raw.trim(), 10);
  return Number.isFinite(n) ? n : -1;
};

async function waitForSwarmPeers(window) {
  // Opening the Nodes menu starts the renderer's Bee status polling.
  const menuButton = window.locator('#bee-menu-button');
  const dropdown = window.locator('#bee-menu-dropdown');
  await menuButton.click();
  await expect(dropdown).toHaveClass(/open/);
  await expect
    .poll(() => readPeerCount(window.locator('#bee-peers-count')), {
      message: `Waiting for Swarm connected peers > ${PEER_TARGET}`,
      timeout: PEER_TIMEOUT_MS,
      intervals: [500],
    })
    .toBeGreaterThan(PEER_TARGET);
  await menuButton.click();
  await expect(dropdown).not.toHaveClass(/open/);
}

async function openDapp(window, url) {
  const input = window.locator('[data-test="address-input"]');
  await input.click();
  await input.fill(url);
  await input.press('Enter');
  await expect(input).toHaveValue(new RegExp(`^${url.replace(/[./]/g, '\\$&')}`), {
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  // The fixture fills #detect once its scripts ran; an error page never does.
  await expect
    .poll(
      () => evalInActiveWebview(window, 'document.querySelector("#detect")?.textContent || ""'),
      {
        message: `Waiting for the fixture page at ${url} to render`,
        timeout: PAGE_RENDER_TIMEOUT_MS,
        intervals: [1_000, 2_000, 5_000],
      }
    )
    .toContain('window.dapp and window.swarm present');
}

// The fixture's harness renders one table row per check:
// <td>#</td><td>name</td><td class="pass|fail|skip">…</td><td><code>detail</code></td>
const READ_ROWS = `
  [...document.querySelectorAll('#results tbody tr')].map((tr) => {
    const td = tr.querySelectorAll('td');
    return { name: td[1].textContent, result: td[2].className, detail: td[3].textContent };
  })
`;

const LAST_CHECK = 'a Swarm method without its row rejects 4100';

async function collectEvidence({ electronApp }, testInfo) {
  try {
    const userData = await electronApp.evaluate(() => process.env.FREEDOM_TEST_USER_DATA);
    const file = testInfo.outputPath('main.log');
    fs.writeFileSync(file, fs.readFileSync(path.join(userData, 'logs', 'main.log'), 'utf8'));
    await testInfo.attach('main.log', { path: file, contentType: 'text/plain' });
  } catch (err) {
    console.warn(`[dapps-swarm live] main log unavailable: ${err.message}`);
  }
}

test.describe('live window.dapp on bzz://', () => {
  test.skip(
    !HAS_ANT_BINARY,
    `Live E2E needs the Ant binary at ${ANT_BINARY_PATH}. Run \`npm run ant:download\` to fetch it.`
  );
  test.skip(
    !FIXTURE_REF,
    'Set FREEDOM_LIVE_DAPP_BZZ to the Swarm reference of the published test-dapps/swarm folder.'
  );

  test.afterEach(async ({ electronApp }, testInfo) => {
    await collectEvidence({ electronApp }, testInfo);
  });

  test('bzz reference: the node serves the dapp; unified sheet, no second Swarm prompt, reference bzz:<ref>', async ({
    window,
  }, testInfo) => {
    await waitForSwarmPeers(window);
    const url = `bzz://${FIXTURE_REF}/`;
    await openDapp(window, url);

    // Request: the unified sheet carries files:private and the four Swarm rows.
    await evalInActiveWebview(window, 'document.querySelector("#connect").click(); "clicked"');
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
    await expect(
      window.locator('#dapp-sheet-rows .dapps-sheet-row[data-id^="swarm:"]')
    ).toHaveCount(4);
    await expect(
      window.locator('#dapp-sheet-rows .dapps-sheet-row[data-id="files:private"]')
    ).toHaveCount(1);
    await window.locator('#dapp-sheet-approve').click();
    await expect
      .poll(() => evalInActiveWebview(window, READ_ROWS), { timeout: 15_000 })
      .toMatchObject([{ result: 'pass' }]);

    // Run the fixture's battery; its last check is always the 4100 one.
    await evalInActiveWebview(window, 'document.querySelector("#run").click(); "clicked"');
    await expect
      .poll(
        async () => {
          const rows = (await evalInActiveWebview(window, READ_ROWS)) || [];
          return rows.some((r) => r.name.startsWith(LAST_CHECK));
        },
        { message: 'Waiting for the fixture battery to finish', timeout: RUN_TIMEOUT_MS }
      )
      .toBe(true);
    const rows = await evalInActiveWebview(window, READ_ROWS);
    const manifest = await evalInActiveWebview(window, 'window.dapp.getManifest()');
    testInfo.annotations.push({ type: 'rows', description: JSON.stringify(rows) });
    testInfo.annotations.push({ type: 'manifest', description: JSON.stringify(manifest) });
    for (const r of rows)
      console.log(`[dapps-swarm live] ${r.result.padEnd(4)} ${r.name} — ${r.detail}`);

    expect(rows.filter((r) => r.result === 'fail')).toEqual([]);
    const byName = (prefix) => rows.find((r) => r.name.startsWith(prefix));
    expect(byName('dapp_getProviders lists swarm')).toMatchObject({ result: 'pass' });
    expect(byName('swarm_requestAccess resolves at once')).not.toMatchObject({ result: 'fail' });
    // The shipped Swarm prompt never appeared: the unified grant covers it.
    await expect(window.locator('#sidebar-swarm-connect')).toBeHidden();

    const caps = byName('swarm_getCapabilities');
    if (caps.result === 'pass') {
      // A funded node: every write check ran and passed.
      for (const prefix of [
        'publish hook',
        'swarm_readData',
        'swarm_createFeed',
        'swarm_subscribe (gsoc)',
      ]) {
        expect(byName(prefix)).toMatchObject({ result: 'pass' });
      }
    } else {
      console.log(`[dapps-swarm live] write checks skipped: ${caps.detail}`);
    }

    // §5.1: a raw bzz reference is its own root; nothing can move under it.
    expect(manifest).toMatchObject({
      version: '1.0.0',
      signed: false,
      updatePending: false,
      reference: `bzz:${FIXTURE_REF}`,
    });
  });
});
