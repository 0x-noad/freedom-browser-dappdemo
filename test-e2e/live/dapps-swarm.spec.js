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
//   FREEDOM_LIVE_SWARM_LOCAL
//                           set by test-dapps/_tools/live-swarm.js: the node on
//                           127.0.0.1:1633 is a local `bee dev` holding the
//                           fixture, so no peers are waited for
//
//   FREEDOM_LIVE_SWARM_FUNDED
//                           set by live-swarm.js --node: the node on 1633 is a
//                           real, connected node with a usable postage batch
//                           (another Freedom's, proxied). Every row is ticked,
//                           the run starts with a seeded, locked vault, and
//                           every write check is asserted to pass, with each
//                           per-call prompt (publish, feed, send, the vault
//                           unlock inside the feed prompt) approved as it comes
//
// Without a node on 1633 the run starts a fresh Ant with an empty data dir and
// no postage batch: the fixture's publish, feed and GSOC checks report
// "skipped" and the read-side checks are what this spec asserts. A Bee/Ant
// node already serving on 127.0.0.1:1633 is adopted instead (live-fixtures.js
// seeds that decision); with a usable batch on it the write checks run too and
// are asserted to pass.
//
// The dev node runs the same battery as a funded one and every check is
// asserted to pass: every row ticked, a seeded vault for the publisher key,
// every per-call prompt approved. Two things make that possible. Bee's dev
// mode refuses direct uploads, so live-swarm.js sets
// FREEDOM_SWARM_DEFERRED_UPLOADS=1 (src/main/swarm/upload-mode.js) and the
// publish, chunk and single-owner-chunk uploads go deferred for the run. And
// dev mode has no store behind `POST /chunks` and `POST /soc` at all
// ("operation (is) not supported in dev mode", Bee 2.7.0), so live-swarm.js
// puts test-dapps/_tools/bee-dev-shim.js on 1633 in front of the dev node:
// the shim stores chunks and single-owner chunks, answers feed lookups and
// delivers GSOC payloads to subscribers, and forwards everything else. On a
// funded node the one tolerated outcome is GSOC delivery back to the node's
// own subscription, which the network makes or does not.

const fs = require('fs');
const path = require('path');
const { test, expect, HAS_ANT_BINARY, ANT_BINARY_PATH } = require('../live-fixtures');

const FIXTURE_REF = (process.env.FREEDOM_LIVE_DAPP_BZZ || '').trim().toLowerCase();
const LOCAL_NODE = process.env.FREEDOM_LIVE_SWARM_LOCAL === '1';
const FUNDED_NODE = process.env.FREEDOM_LIVE_SWARM_FUNDED === '1';
// The seeded vault's password (a throwaway identity for the publisher key).
const VAULT_PASSWORD = 'live-swarm-check';

// Same cold-start budget as eth-sites.spec.js: a fresh light node usually
// crosses 20 peers in 30–180 s.
const PEER_TARGET = 20;
const PEER_TIMEOUT_MS = 7 * 60_000;
const NAVIGATION_TIMEOUT_MS = 120_000;
const PAGE_RENDER_TIMEOUT_MS = 180_000;
// Real uploads, two feed writes and a GSOC round-trip (up to 60 s) on a
// funded node take longer than the dev node's refusals.
const RUN_TIMEOUT_MS = LOCAL_NODE || FUNDED_NODE ? 300_000 : 120_000;

// Only the Swarm node is needed; IPFS, Radicle and Tor stay off.
test.use({
  seedSettings: {
    startAntAtLaunch: true,
    startIpfsAtLaunch: false,
    startRadicleAtLaunch: false,
    startTorAtLaunch: false,
  },
  seedVault: LOCAL_NODE || FUNDED_NODE ? VAULT_PASSWORD : null,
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

async function waitForSwarmNode(window) {
  if (LOCAL_NODE || FUNDED_NODE) {
    // An adopted node: wait for the manager to report it (the dev node has
    // no peers to count; the funded one already has its own).
    await expect
      .poll(async () => (await window.evaluate(() => window.ant.getStatus()))?.status, {
        message: 'Waiting for the Swarm node manager to adopt the local node',
        timeout: 60_000,
        intervals: [500, 1000],
      })
      .toBe('running');
    return;
  }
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

async function openInternalPage(window, url) {
  const input = window.locator('[data-test="address-input"]');
  await input.click();
  await input.fill(url);
  await input.press('Enter');
}

let pageFor = null;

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
// Rows left unticked on the dev node (see the header).
const SWARM_ROWS = ['swarm:publish', 'swarm:feeds', 'swarm:signing', 'swarm:messaging'];

// Approves every per-call prompt the battery raises, in order, and returns
// what each one named: `publish: <site> <type> <size>`, `feed: <wants> <name>`,
// `messaging: <title> <wants> <topic>`, and `feed: unlocked the vault` when
// the feed prompt met a locked vault and was unlocked with the password.
function approvePrompts(window, isDone) {
  return (async () => {
    const seen = [];
    const text = async (id) =>
      (
        (await window
          .locator(id)
          .textContent()
          .catch(() => '')) || ''
      ).trim();
    const visible = (id) =>
      window
        .locator(id)
        .isVisible()
        .catch(() => false);
    const click = (id) =>
      window
        .locator(id)
        .click({ timeout: 5_000 })
        .catch(() => {});
    const unlockWith = async (link, input, submit) => {
      if (await visible(link)) await click(link);
      await window
        .locator(input)
        .fill(VAULT_PASSWORD)
        .catch(() => {});
      await click(submit);
    };
    while (!isDone()) {
      if (await visible('#sidebar-swarm-publish-approve')) {
        seen.push(
          `publish: ${await text('#swarm-publish-site')} ${await text('#swarm-publish-type')} ${await text('#swarm-publish-size')}`
        );
        await click('#swarm-publish-confirm');
        await window.waitForTimeout(500);
      } else if (await visible('#sidebar-swarm-feed-approve')) {
        // The feed screen shows its unlock section until its vault status
        // check answers; give that a moment so an unlocked vault is not
        // "unlocked" again.
        await window.waitForTimeout(400);
        if (await visible('#swarm-feed-unlock')) {
          await unlockWith(
            '#swarm-feed-password-link',
            '#swarm-feed-password-input',
            '#swarm-feed-password-submit'
          );
          seen.push('feed: unlocked the vault');
          await window.waitForTimeout(800);
        } else if (
          await window
            .locator('#swarm-feed-approve')
            .isEnabled()
            .catch(() => false)
        ) {
          seen.push(`feed: ${await text('#swarm-feed-wants')} ${await text('#swarm-feed-name')}`);
          await click('#swarm-feed-approve');
          await window.waitForTimeout(500);
        } else {
          await window.waitForTimeout(200);
        }
      } else if (await visible('#sidebar-swarm-messaging-approve')) {
        seen.push(
          `messaging: ${await text('#swarm-messaging-title')} ${await text('#swarm-messaging-wants')} ${await text('#swarm-messaging-topic')}`
        );
        await click('#swarm-messaging-confirm');
        await window.waitForTimeout(500);
      } else if (await visible('#sidebar-vault-unlock')) {
        await unlockWith(
          '#vault-unlock-password-link',
          '#vault-unlock-password-input',
          '#vault-unlock-password-submit'
        );
        seen.push('vault: unlocked');
        await window.waitForTimeout(800);
      } else {
        await window.waitForTimeout(200);
      }
    }
    return seen;
  })();
}

/**
 * Add on the sheet. The seeded vault is sealed at launch and an Add that
 * commits rows needs it open (SPEC.md §6.11), so the unlock prompt follows
 * the first Add; it is answered with the vault's password.
 */
async function approveSheet(window) {
  await window.locator('#dapp-sheet-approve').click();
  const unlock = window.locator('#sidebar-vault-unlock');
  const shown = await unlock
    .waitFor({ state: 'visible', timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return;
  const link = window.locator('#vault-unlock-password-link');
  if (await link.isVisible().catch(() => false)) await link.click();
  await window.locator('#vault-unlock-password-input').fill(VAULT_PASSWORD);
  await window.locator('#vault-unlock-password-submit').click();
  await unlock.waitFor({ state: 'hidden', timeout: 10_000 });
}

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
    electronApp,
    window,
  }, testInfo) => {
    pageFor = async (suffix) => {
      await expect
        .poll(() => electronApp.windows().some((w) => w.url().includes(suffix)), {
          timeout: 15_000,
        })
        .toBe(true);
      const page = electronApp.windows().find((w) => w.url().includes(suffix));
      await page.waitForLoadState('domcontentloaded');
      return page;
    };
    await waitForSwarmNode(window);
    const url = `bzz://${FIXTURE_REF}/`;
    await openDapp(window, url);

    // Request: the unified sheet carries files:own and the four Swarm rows.
    await evalInActiveWebview(window, 'document.querySelector("#connect").click(); "clicked"');
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
    await expect(
      window.locator('#dapp-sheet-rows .dapps-sheet-row[data-id^="swarm:"]')
    ).toHaveCount(4);
    await expect(
      window.locator('#dapp-sheet-rows .dapps-sheet-row[data-id="files:own"]')
    ).toHaveCount(1);
    // Each Swarm row carries an always-allow toggle, off by default; the
    // sheet says publishing spends postage (providers/swarm.md §9.1).
    for (const id of SWARM_ROWS) {
      const toggle = window.locator(
        `#dapp-sheet-rows .dapps-sheet-row[data-id="${id}"] input[data-role="always-allow"]`
      );
      await expect(toggle).toHaveCount(1);
      await expect(toggle).not.toBeChecked();
    }
    await expect(window.locator('#dapp-sheet-notes')).toContainText(
      'Publishing spends your Swarm postage'
    );
    await approveSheet(window);
    await expect
      .poll(() => evalInActiveWebview(window, READ_ROWS), { timeout: 15_000 })
      .toMatchObject([{ result: 'pass' }]);

    // Run the fixture's battery; its last check is always the 4100 one. The
    // per-call prompts (always-allow is off) are approved as they appear.
    await evalInActiveWebview(window, 'document.querySelector("#run").click(); "clicked"');
    let finished = false;
    const prompts = approvePrompts(window, () => finished);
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
    testInfo.annotations.push({ type: 'prompts', description: JSON.stringify(seen) });
    for (const p of seen) console.log(`[dapps-swarm live] prompt: ${p}`);
    const rows = await evalInActiveWebview(window, READ_ROWS);
    const manifest = await evalInActiveWebview(window, 'window.dapp.getManifest()');
    testInfo.annotations.push({ type: 'rows', description: JSON.stringify(rows) });
    testInfo.annotations.push({ type: 'manifest', description: JSON.stringify(manifest) });
    for (const r of rows)
      console.log(`[dapps-swarm live] ${r.result.padEnd(4)} ${r.name} — ${r.detail}`);

    const byName = (prefix) => rows.find((r) => r.name.startsWith(prefix));
    // The one tolerated failure, on a funded node only: a GSOC message not
    // delivered back within the fixture's budget. The subscribe, the per-send
    // prompts and the sends themselves are asserted below; delivery to a light
    // node's own subscription is the network's to make. The dev node's shim
    // delivers deterministically.
    const gsocUndelivered = (r) =>
      FUNDED_NODE &&
      r.name.startsWith('swarm_subscribe (gsoc)') &&
      /no message within/.test(r.detail);
    expect(rows.filter((r) => r.result === 'fail' && !gsocUndelivered(r))).toEqual([]);
    if (LOCAL_NODE || FUNDED_NODE) {
      // What the details page records after the run (providers/swarm.md §9.2):
      // the app-scoped publisher identity, the feed and the publish history.
      const details = await window.evaluate((k) => window.dapps.get(k), `bzz://${FIXTURE_REF}`);
      const { swarm } = details.sections.find((x) => x.id === 'swarm');
      testInfo.annotations.push({ type: 'details', description: JSON.stringify(swarm) });
      console.log(`[dapps-swarm live] details.swarm: ${JSON.stringify(swarm)}`);
      expect(swarm).toMatchObject({ connected: true });
      expect(swarm.feeds.map((f) => f.name)).toContain('spec-check');
      expect(swarm.publishHistory.length).toBeGreaterThan(0);
      // SPEC §6.12, providers/swarm.md §9.5: the dapp activity log, by visit;
      // each write was put to the user on its own prompt, and a publish's
      // target is the reference it produced.
      const logged = details.activity.flatMap((v) => v.entries).filter((e) => e.provider === 'swarm');
      const actions = logged.map((e) => e.action);
      for (const method of ['swarm_publishData', 'swarm_publishFiles', 'swarm_writeFeedEntry', 'swarm_sendGsoc'])
        expect(actions).toContain(method);
      expect(logged.every((e) => e.via === 'prompt' && e.outcome === 'ok')).toBe(true);
      expect(logged.find((e) => e.action === 'swarm_publishData').target).toMatch(/^[0-9a-f]{64}$/);
      expect(logged.find((e) => e.action === 'swarm_writeFeedEntry').target).toBe('spec-check');
    }
    expect(byName('dapp_getProviders lists swarm')).toMatchObject({ result: 'pass' });
    expect(byName('swarm_requestAccess resolves at once')).not.toMatchObject({ result: 'fail' });
    // The shipped Swarm prompt never appeared: the unified grant covers it.
    await expect(window.locator('#sidebar-swarm-connect')).toBeHidden();

    const caps = byName('swarm_getCapabilities');
    if (LOCAL_NODE || FUNDED_NODE || caps.result === 'pass') {
      // A node with a usable batch: every write check ran, each behind its
      // per-call prompt; messaging is held, so the 4100 check is skipped.
      expect(caps).toMatchObject({ result: 'pass' });
      for (const prefix of [
        'publication record',
        'the published reference serves',
        'swarm_readData',
        'swarm_readChunk',
        'swarm_publishFiles',
        'swarm_createFeed',
        'swarm_updateFeed',
        'swarm_getSigningIdentity',
        'swarm_writeSingleOwnerChunk',
      ]) {
        expect(byName(prefix)).toMatchObject({ result: 'pass' });
      }
      const gsoc = byName('swarm_subscribe (gsoc)');
      if (gsoc.result !== 'pass') {
        expect(gsocUndelivered(gsoc)).toBe(true);
        console.log(`[dapps-swarm live] GSOC delivery not observed: ${gsoc.detail.split('\n')[0]}`);
        testInfo.annotations.push({ type: 'gsoc', description: 'delivery not observed' });
      }
      expect(byName(LAST_CHECK)).toMatchObject({ result: 'skip' });
      // publishData and publishChunk: one per-call prompt each, naming the
      // site, the type and the size (providers/swarm.md §9.1).
      const publishPrompts = seen.filter((s) => s.startsWith('publish:'));
      expect(publishPrompts).toHaveLength(3);
      expect(publishPrompts[0]).toMatch(/^publish: bzz:\/\/[0-9a-f]{64} text\/plain \d+ B$/);
      expect(publishPrompts[1]).toMatch(/^publish: bzz:\/\/[0-9a-f]{64} Swarm chunk \d+ B$/);
      // publishFiles: the collection's prompt names the site and its size too.
      expect(publishPrompts[2]).toMatch(/^publish: bzz:\/\/[0-9a-f]{64} .+ \d+(\.\d+)? (B|KB)$/);
      // The feed prompts name the feed; the vault is already open, since the
      // sheet's Add unlocked it (SPEC.md §6.11), so no feed prompt met a
      // locked vault; the signing-identity prompt names the identity.
      expect(seen).not.toContain('feed: unlocked the vault');
      // createFeed, writeFeedEntry and updateFeed each prompted; the signing
      // identity and the single-owner chunk write prompted too.
      expect(
        seen.filter((s) => /^feed: wants to create and manage feeds spec-check$/.test(s)).length
      ).toBeGreaterThanOrEqual(3);
      expect(
        seen.filter((s) => /^feed: wants to use your publisher identity/.test(s)).length
      ).toBeGreaterThanOrEqual(2);
      // Every GSOC send prompted (always-allow is off), naming the kind and topic.
      const sends = seen.filter((s) => s.startsWith('messaging:'));
      expect(sends.length).toBeGreaterThanOrEqual(1);
      for (const m of sends) expect(m).toMatch(/\(GSOC\) freedom-dapp-spec\/check\//);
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

    if (LOCAL_NODE || FUNDED_NODE) {
      // providers/swarm.md §9.2: revoking swarm:feeds removes the grant and
      // keeps the feed record; swarm_listFeeds (public) still returns it.
      await openInternalPage(
        window,
        `freedom://dapps/${encodeURIComponent(`bzz://${FIXTURE_REF}`)}`
      );
      const details = await pageFor('/pages/dapps.html');
      await expect(details.locator('#d-key')).toHaveText(`bzz://${FIXTURE_REF}`);
      await expect(details.locator('[data-test="dapp-section-swarm"]')).toContainText('spec-check');
      await details
        .locator('[data-test="cap-row-swarm:feeds"] button', { hasText: 'Revoke' })
        .click();
      await expect(details.locator('[data-test="cap-row-swarm:feeds"]')).toContainText('Not granted');
      await expect(details.locator('[data-test="dapp-section-swarm"]')).toContainText('spec-check');
      await openDapp(window, url);
      const feeds = await evalInActiveWebview(
        window,
        'window.swarm.listFeeds().then((l) => l.map((f) => f.name), (e) => "error " + e.code)'
      );
      expect(feeds).toContain('spec-check');
      const refused = await evalInActiveWebview(
        window,
        'window.swarm.createFeed({ name: "after-revoke" }).then(() => "created", (e) => e.code + " " + (e.data && e.data.reason || ""))'
      );
      expect(refused).toBe('4100 feed_not_granted');
    }
  });

  test('no Swarm row ticked: the key stays unconnected and requestAccess opens the unified sheet again', async ({
    window,
  }) => {
    // providers/swarm.md §3, §11 checklist: a dapp added without any Swarm
    // row is unconnected, and its swarm_requestAccess goes back to the
    // unified sheet with the manifest's Swarm rows, never the shipped
    // connect prompt (P33).
    await waitForSwarmNode(window);
    await openDapp(window, `bzz://${FIXTURE_REF}/`);
    await evalInActiveWebview(window, 'document.querySelector("#connect").click(); "clicked"');
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
    for (const id of SWARM_ROWS) {
      await window
        .locator(
          `#dapp-sheet-rows .dapps-sheet-row[data-id="${id}"] input[type="checkbox"]:not([data-role])`
        )
        .setChecked(false);
    }
    await approveSheet(window);
    await expect
      .poll(() => evalInActiveWebview(window, READ_ROWS), { timeout: 15_000 })
      .toMatchObject([{ result: 'pass' }]);
    const key = `bzz://${FIXTURE_REF}`;
    expect(await window.evaluate((k) => window.swarmPermissions.getPermission(k), key)).toBeNull();

    // __a holds the outcome once settled; reading a pending promise through
    // executeJavaScript would await it instead.
    await evalInActiveWebview(
      window,
      'window.__a = undefined; window.swarm.requestAccess().then((r) => { window.__a = "connected " + JSON.stringify(r); }, (e) => { window.__a = "rejected " + e.code; }); "sent"'
    );
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10_000 });
    await expect(window.locator('#sidebar-swarm-connect')).toBeHidden();
    await expect(
      window.locator('#dapp-sheet-rows .dapps-sheet-row[data-id^="swarm:"]')
    ).toHaveCount(4);
    // Nothing settles the sheet but the user.
    await window.waitForTimeout(6_000);
    expect(await evalInActiveWebview(window, 'window.__a')).toBeUndefined();
    await window.locator('#dapp-sheet-reject').click();
    await expect.poll(() => evalInActiveWebview(window, 'window.__a')).toBe('rejected 4001');
    expect(await window.evaluate((k) => window.swarmPermissions.getPermission(k), key)).toBeNull();
  });

  test('every Swarm row with always-allow on: the battery runs with no per-call prompt', async ({
    window,
  }, testInfo) => {
    test.skip(!(LOCAL_NODE || FUNDED_NODE), 'needs a node with a usable batch');
    test.setTimeout(RUN_TIMEOUT_MS + 60_000);
    // providers/swarm.md §9.1 manual check: with every row ticked and
    // always-allow on, publish, feed and send run without a prompt. The vault
    // unlock for the publisher key is the one screen that may still appear.
    await waitForSwarmNode(window);
    await openDapp(window, `bzz://${FIXTURE_REF}/`);
    await evalInActiveWebview(window, 'document.querySelector("#connect").click(); "clicked"');
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
    for (const id of SWARM_ROWS) {
      await window
        .locator(
          `#dapp-sheet-rows .dapps-sheet-row[data-id="${id}"] input[data-role="always-allow"]`
        )
        .check();
    }
    await approveSheet(window);
    await expect
      .poll(() => evalInActiveWebview(window, READ_ROWS), { timeout: 15_000 })
      .toMatchObject([{ result: 'pass' }]);
    await evalInActiveWebview(window, 'document.querySelector("#run").click(); "clicked"');
    let finished = false;
    const prompts = approvePrompts(window, () => finished);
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
    testInfo.annotations.push({ type: 'prompts', description: JSON.stringify(seen) });
    for (const r of rows)
      console.log(`[dapps-swarm live always-allow] ${r.result.padEnd(4)} ${r.name} — ${r.detail}`);
    const gsocUndelivered = (r) =>
      FUNDED_NODE &&
      r.name.startsWith('swarm_subscribe (gsoc)') &&
      /no message within/.test(r.detail);
    expect(rows.filter((r) => r.result === 'fail' && !gsocUndelivered(r))).toEqual([]);
    for (const prefix of [
      'publication record',
      'swarm_readData',
      'swarm_readChunk',
      'swarm_publishFiles',
      'swarm_createFeed',
      'swarm_updateFeed',
      'swarm_getSigningIdentity',
      'swarm_writeSingleOwnerChunk',
    ]) {
      expect(rows.find((r) => r.name.startsWith(prefix))).toMatchObject({ result: 'pass' });
    }
    // No publish, feed or messaging prompt: only the vault unlock, if any.
    const perCall = seen.filter((p) => !/^(vault: unlocked|feed: unlocked the vault)$/.test(p));
    expect(perCall).toEqual([]);
  });
});
