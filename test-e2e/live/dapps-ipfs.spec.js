// Real-network E2E: window.dapp on a content-addressed origin served by the
// native freedom-ipfs node (FreedomBrowserDappSpec §3.2, §5.1, §7).
//
// The content is test-dapps/ipfs, pinned somewhere the node's delegated
// routing can find it (test-dapps/README.md, "Live run"). Environment:
//
//   FREEDOM_LIVE_DAPP_CID   the folder's CID (default: the checked-in
//                           fixture's current CID)
//   FREEDOM_LIVE_DAPP_IPNS  an IPNS key (k51…) published at that CID
//                           (default: the key published for the suite)
//   FREEDOM_LIVE_DAPP_UPDATE_CID
//                           the CID of the same fixture with its manifest
//                           version bumped (default: the pinned 1.0.1 build)
//   FREEDOM_LIVE_DAPP_IPNS_KEYNAME
//                           the local Kubo key name owning the IPNS key; the
//                           update case republishes the name at the bumped
//                           build mid-test and restores it after, and is
//                           skipped when this is unset
//
// Steps per origin: wait for the native node, load the page, request
// files:private, add on the sheet, run the fixture's battery, read
// dapp_getManifest and check the recorded root reference. On failure the
// node's status and the main log are attached.

const fs = require('fs');
const path = require('path');
const { test, expect, HAS_IPFS_NATIVE_ADDON, IPFS_NATIVE_ADDON_PATH } = require('../live-fixtures');

const FIXTURE_CID =
  process.env.FREEDOM_LIVE_DAPP_CID ||
  'bafybeihw76npioufgxqelcbdub6dmucs6jqj6dp2izy4ufsfpmnademqia';
// The pinned fixtures (test-dapps/README.md, "Live run"): the base build and
// the same folder with its manifest version at 1.0.1. Both stay pinned so the
// suite needs no upload step; the IPNS name is published from a local Kubo key
// (its record lasts 48 h and is republished while that daemon runs), so the
// ipns cases need that daemon or a fresh publish, and FREEDOM_LIVE_DAPP_IPNS
// names a different key when the name was published elsewhere.
const UPDATE_CID =
  process.env.FREEDOM_LIVE_DAPP_UPDATE_CID ||
  'bafybeieatltgbsarmi6kdgbclkv6xlhpkfhyfvchi7ngd6qpqwkne7samu';
const IPNS_KEY =
  process.env.FREEDOM_LIVE_DAPP_IPNS ||
  'k51qzi5uqu5dlgsh7j1d3xsjtht8mbn5drrl3man1k6eypsmcxvhuzz6qyk79c';
// Set only on the machine whose Kubo owns the key: the update case republishes
// the name mid-test and restores it; without it the case is skipped.
const IPNS_KEY_NAME = process.env.FREEDOM_LIVE_DAPP_IPNS_KEYNAME || '';
const { execFileSync } = require('child_process');
// An IPNS publish through the DHT takes about a minute; a resolver may hold
// the previous record for its TTL on top of that.
const PUBLISH_TIMEOUT_MS = 4 * 60_000;
const UPDATE_SEEN_TIMEOUT_MS = 5 * 60_000;

// FREEDOM_LIVE_DAPP_IPNS_OFFLINE publishes without peers (the throwaway
// Kubo of test-dapps/_tools/live-ipfs-local.js); the daemon is IPFS_PATH's.
function publishName(cid) {
  execFileSync(
    'ipfs',
    [
      'name',
      'publish',
      `--key=${IPNS_KEY_NAME}`,
      ...(process.env.FREEDOM_LIVE_DAPP_IPNS_OFFLINE === '1' ? ['--allow-offline'] : []),
      '--ttl=10s',
      '--lifetime=48h',
      `/ipfs/${cid}`,
    ],
    { stdio: 'inherit', timeout: PUBLISH_TIMEOUT_MS }
  );
}

const IPFS_START_TIMEOUT_MS = 60_000;
const NAVIGATION_TIMEOUT_MS = 120_000;
const PAGE_RENDER_TIMEOUT_MS = 120_000;

// Only the IPFS node is needed; Bee, Radicle and Tor stay off.
test.use({
  seedSettings: {
    startAntAtLaunch: false,
    startIpfsAtLaunch: true,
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

async function waitForNode(window) {
  await expect
    .poll(async () => (await window.evaluate(() => window.ipfs.getStatus())).status, {
      message: 'Waiting for the native IPFS node to start',
      timeout: IPFS_START_TIMEOUT_MS,
      intervals: [500, 1000],
    })
    .toBe('running');
}

async function openDapp(window, url) {
  const input = window.locator('[data-test="address-input"]');
  await input.click();
  await input.fill(url);
  await input.press('Enter');
  await expect(input).toHaveValue(new RegExp(`^${url.replace(/[./]/g, '\\$&')}`), {
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  // The fixture's page sets #origin once its scripts ran; an error page never does.
  await expect
    .poll(
      () => evalInActiveWebview(window, 'document.querySelector("#origin")?.textContent || ""'),
      {
        message: `Waiting for the fixture page at ${url} to render`,
        timeout: PAGE_RENDER_TIMEOUT_MS,
        intervals: [1_000, 2_000, 5_000],
      }
    )
    .toContain('expected key');
}

async function addAndRun(window) {
  expect(await evalInActiveWebview(window, 'typeof window.dapp')).toBe('object');
  await evalInActiveWebview(window, 'document.querySelector("#connect").click(); "clicked"');
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
  await window.locator('#dapp-sheet-approve').click();
  await expect
    .poll(() => evalInActiveWebview(window, 'window.__results.length'), { timeout: 15_000 })
    .toBe(1);
  await evalInActiveWebview(window, 'document.querySelector("#run").click(); "clicked"');
  await expect
    .poll(() => evalInActiveWebview(window, 'window.__results.length'), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(5);
  const results = await evalInActiveWebview(window, 'window.__results');
  const manifest = await evalInActiveWebview(window, 'window.dapp.getManifest()');
  return { results, manifest };
}

async function collectEvidence({ electronApp, window }, testInfo) {
  const write = async (name, body, contentType) => {
    const file = testInfo.outputPath(name);
    fs.writeFileSync(file, body);
    await testInfo.attach(name, { path: file, contentType });
  };
  try {
    const status = await window.evaluate(() => window.ipfs.getStatus());
    await write('ipfs-status.json', JSON.stringify(status, null, 2), 'application/json');
  } catch (err) {
    console.warn(`[dapps-ipfs live] IPFS status unavailable: ${err.message}`);
  }
  try {
    const userData = await electronApp.evaluate(() => process.env.FREEDOM_TEST_USER_DATA);
    await write(
      'main.log',
      fs.readFileSync(path.join(userData, 'logs', 'main.log'), 'utf8'),
      'text/plain'
    );
  } catch (err) {
    console.warn(`[dapps-ipfs live] main log unavailable: ${err.message}`);
  }
}

test.describe('live window.dapp on ipfs:// and ipns://', () => {
  test.skip(
    !HAS_IPFS_NATIVE_ADDON,
    `Live E2E needs the freedom-ipfs native addon at ${IPFS_NATIVE_ADDON_PATH}. Run \`npm run ipfs:download\` to fetch it.`
  );

  test.afterEach(async ({ electronApp, window }, testInfo) => {
    await collectEvidence({ electronApp, window }, testInfo);
  });

  test('raw CID: the node serves the dapp; key ipfs://<cid>, reference ipfs:<cid>', async ({
    window,
  }, testInfo) => {
    await waitForNode(window);
    const url = `ipfs://${FIXTURE_CID}/`;
    await openDapp(window, url);
    const { results, manifest } = await addAndRun(window);
    testInfo.annotations.push({ type: 'manifest', description: JSON.stringify(manifest) });
    expect(results.filter((r) => r.ok === false)).toEqual([]);
    expect(manifest).toMatchObject({
      signed: false,
      updatePending: false,
      reference: `ipfs:${FIXTURE_CID}`,
    });
  });

  test('ipns key: the node resolves the name; the reference is the root it served', async ({
    window,
  }, testInfo) => {
    await waitForNode(window);
    const url = `ipns://${IPNS_KEY}/`;
    await openDapp(window, url);
    const { results, manifest } = await addAndRun(window);
    testInfo.annotations.push({ type: 'manifest', description: JSON.stringify(manifest) });
    expect(results.filter((r) => r.ok === false)).toEqual([]);
    // §5.1: freedom-ipfs's native gateway names the resolved root in its ETag,
    // so an ipns dapp records the CID the name resolved to.
    expect(manifest.reference).toBe(`ipfs:${FIXTURE_CID}`);
    console.log(`[dapps-ipfs live] ipns reference: ${manifest.reference}`);
  });

  test('ipns update: the name moving to a new build raises the update notice (§5.2)', async ({
    window,
  }, testInfo) => {
    test.skip(
      !IPNS_KEY_NAME,
      'Set FREEDOM_LIVE_DAPP_IPNS_KEYNAME to the local Kubo key that owns the IPNS name.'
    );
    test.setTimeout(15 * 60_000);
    await waitForNode(window);
    const url = `ipns://${IPNS_KEY}/`;
    await openDapp(window, url);
    const { manifest: before } = await addAndRun(window);
    expect(before).toMatchObject({ version: '1.0.0', reference: `ipfs:${FIXTURE_CID}` });

    const listPrivate = () =>
      evalInActiveWebview(
        window,
        'window.dapp.files.list({ root: "private" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
      );
    try {
      publishName(UPDATE_CID);
      // Reload until the node resolves the new record and the core raises the notice.
      await expect
        .poll(
          async () => {
            await openDapp(window, url);
            return listPrivate();
          },
          {
            message: 'Waiting for the moved name to raise update_pending',
            timeout: UPDATE_SEEN_TIMEOUT_MS,
            intervals: [5_000, 15_000],
          }
        )
        .toBe('4100 update_pending');
      const pending = await evalInActiveWebview(window, 'window.dapp.getManifest()');
      expect(pending).toMatchObject({
        version: '1.0.0',
        updatePending: true,
        pendingVersion: '1.0.1',
      });
      testInfo.annotations.push({ type: 'pending', description: JSON.stringify(pending) });

      await window.locator('#dapp-indicator').click();
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
      await expect(window.locator('#dapp-sheet-intro')).toContainText('1.0.0 → 1.0.1');
      await window.locator('#dapp-sheet-approve').click();
      await expect.poll(listPrivate, { timeout: 15_000 }).toBe('resolved');
      const after = await evalInActiveWebview(window, 'window.dapp.getManifest()');
      expect(after).toMatchObject({
        version: '1.0.1',
        updatePending: false,
        reference: `ipfs:${UPDATE_CID}`,
      });
      console.log(`[dapps-ipfs live] update applied: ${JSON.stringify(after)}`);
    } finally {
      publishName(FIXTURE_CID);
    }
  });
});
