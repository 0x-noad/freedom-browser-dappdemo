// window.dapp on content-addressed origins (FreedomBrowserDappSpec §3.2,
// §5.1, §5.2): the harness's ipfs:/ipns: stubs serve test-dapps/ipfs under a
// raw CID, under an IPNS key with and without the gateway's X-Ipfs-Roots
// header, and under an Ethereum name. Checks the key form, the recorded root
// reference, the reference-driven update notice on ipns, and the
// manifest-hash fallback when no root reference is available.

const { test, expect } = require('./fixtures');

// Any well-formed CIDv1 (dag-pb, base32) and IPNS key (libp2p-key, base36) do:
// the harness answers by URL prefix and never decodes them.
const CID_A = 'bafybeid76gtf2xtr3qw76hejhdpcivawx2bcigyyylmkwr7ou55ovhurje';
const CID_B = 'bafybeicz2o5vavcawwgyij3nwj7psuem3kkl3pf2nwy2xze3bsazacqgfa';
const IPNS_KEY = 'k51qzi5uqu5dkkciu33khkzbcmxtyhn376i1e83tya8kuy7z9euedzyr5nhoew';
const IPNS_KEY_NO_ROOTS = 'k51qzi5uqu5dlmhj7u4wu8x7ms6i2h33xq0a5m0bsmlyy4k4oa5f7w8g2t7k9c';
const ENS_NAME = 'ipfsdapp.eth';

const {
  serveIpfsFixture: serveFixture,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
} = require('./dapps-helpers');

/** Requests files:own from the page and adds on the sheet. */
async function addDapp(window, url) {
  await evalInGuest(
    window,
    url,
    'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code + " " + (e.data && e.data.reason)); "sent"'
  );
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
  await window.locator('#dapp-sheet-approve').click();
  await expect.poll(() => evalInGuest(window, url, 'window.__g'), { timeout: 10000 }).toBe('ok');
}

const listOwn = (window, url) =>
  evalInGuest(
    window,
    url,
    'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
  );

test.describe('window.dapp on ipfs:// and ipns:// origins', () => {
  test('raw CID: key ipfs://<cid>, reference ipfs:<cid>, files kept under it', async ({
    electronApp,
    window,
    harness,
  }) => {
    const url = `ipfs://${CID_A}/`;
    await serveFixture(harness, url, { roots: CID_A });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    expect(await evalInGuest(window, url, 'typeof window.dapp')).toBe('object');
    await addDapp(window, url);

    const m = await evalInGuest(window, url, 'window.dapp.getManifest()');
    expect(m).toMatchObject({
      version: '1.0.0',
      signed: false,
      updatePending: false,
      reference: `ipfs:${CID_A}`,
    });

    // The fixture's own battery, driven as the user would.
    await evalInGuest(window, url, 'document.querySelector("#run").click(); "clicked"');
    await expect
      .poll(() => evalInGuest(window, url, 'window.__results.length'), { timeout: 15000 })
      .toBeGreaterThanOrEqual(5);
    const results = await evalInGuest(window, url, 'window.__results');
    expect(results.filter((r) => r.ok === false)).toEqual([]);

    await navigate(window, 'freedom://dapps');
    const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
    await expect(dappsPage.locator('[data-test="dapp-tile"] .dp-tile-key')).toHaveText(`ipfs://${CID_A}`);
    // A web-realm dApp carries no DEV tag.
    await expect(dappsPage.locator('[data-test="dapp-tile"] .dapps-dev-tag')).toHaveCount(0);
    await dappsPage.locator('[data-test="dapp-tile"]').click();
    // About: the build's root reference, cut short, whole on hover and for its copy button.
    const build = dappsPage.locator('[data-test="dapp-build"]');
    await expect(build).toContainText(`ipfs://${CID_A.slice(0, 6)}…${CID_A.slice(-4)}`);
    await expect(build.locator('span').nth(1)).toHaveAttribute('title', `ipfs:${CID_A}`);
  });

  test('ipns with a roots header: the reference is the resolved CID; a new root raises the update notice', async ({
    electronApp,
    window,
    harness,
  }) => {
    const url = `ipns://${IPNS_KEY}/`;
    await serveFixture(harness, url, { roots: CID_A });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await addDapp(window, url);
    expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
      reference: `ipfs:${CID_A}`,
      updatePending: false,
    });
    expect(await listOwn(window, url)).toBe('resolved');

    // The name now points at a new build with a bumped version.
    await serveFixture(harness, url, { roots: CID_B, version: '1.1.0' });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await expect
      .poll(() => listOwn(window, url), { timeout: 15000 })
      .toBe('4100 update_pending');
    expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
      version: '1.0.0',
      reference: `ipfs:${CID_A}`,
      pending: 'update',
      updatePending: true,
      pendingVersion: '1.1.0',
    });

    await window.locator('#dapp-indicator').click();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Update');
    await expect(window.locator('[data-test="dapp-notice-version"]')).toContainText('1.0.0 → 1.1.0');
    // SPEC §5.3, §4.6: an unsigned dapp's notice says so in its Signing row,
    // in its header tag and in the warning box.
    await expect(window.locator('[data-test="dapp-notice-signing"] .dapps-kv-value')).toHaveText('Not signed');
    await expect(window.locator('[data-test="dapp-sheet-signing"]')).toHaveText('unsigned');
    await expect(window.locator('[data-test="dapp-sheet-warnings"]')).toHaveText(
      'This dApp is not signed by its author.'
    );
    // The build: the new reference, shortened, with the previous one behind its (i).
    const build = window.locator('[data-test="dapp-notice-facts"] .dapps-kv-row', { hasText: 'Build' });
    await expect(build.locator('.dapps-mono')).toHaveText(`${CID_B.slice(0, 4)}…${CID_B.slice(-4)}`);
    await build.locator('.dapps-info').click();
    await expect(window.locator('#dapp-sheet-body .dapps-note-inline:visible')).toHaveText(
      `Prev. build: ipfs:${CID_A.slice(0, 4)}…${CID_A.slice(-4)}`
    );
    await window.locator('#dapp-sheet-approve').click();
    await expect.poll(() => listOwn(window, url), { timeout: 15000 }).toBe('resolved');
    const after = await evalInGuest(window, url, 'window.dapp.getManifest()');
    expect(after).toMatchObject({
      version: '1.1.0',
      reference: `ipfs:${CID_B}`,
      updatePending: false,
    });
    expect(after.pending).toBeUndefined();
  });

  test('ipns without a roots header: reference unavailable, manifest hash drives the notice', async ({
    electronApp,
    window,
    harness,
  }) => {
    const url = `ipns://${IPNS_KEY_NO_ROOTS}/`;
    await serveFixture(harness, url);
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await addDapp(window, url);
    expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
      reference: '',
      updatePending: false,
    });

    await navigate(window, 'freedom://dapps');
    const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
    await expect(dappsPage.locator('[data-test="dapp-tile"] .dp-tile-key')).toHaveText(
      `ipns://${IPNS_KEY_NO_ROOTS}`
    );
    await dappsPage.locator('[data-test="dapp-tile"]').click();
    // About names what is known: with no root reference there is no Build row.
    await expect(dappsPage.locator('[data-test="dapp-section-about"]')).toBeVisible();
    await expect(dappsPage.locator('[data-test="dapp-build"]')).toHaveCount(0);

    // Same (unknown) reference, different manifest bytes: §5.1's fallback compares the hash.
    await serveFixture(harness, url, { version: '1.0.1' });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await expect
      .poll(() => listOwn(window, url), { timeout: 15000 })
      .toBe('4100 update_pending');
    await window.locator('#dapp-indicator').click();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await expect(window.locator('[data-test="dapp-notice-version"]')).toContainText('1.0.0 → 1.0.1');
    await window.locator('#dapp-sheet-approve').click();
    await expect.poll(() => listOwn(window, url), { timeout: 15000 }).toBe('resolved');
  });

  test('name host: key is the bare name; the reference comes from the served root', async ({
    electronApp,
    window,
    harness,
  }) => {
    await harness.setEnsFixture(ENS_NAME, {
      type: 'ok',
      protocol: 'ipfs',
      decoded: CID_A,
      uri: `ipfs://${CID_A}`,
      trust: {
        level: 'verified',
        method: 'colibri',
        block: { number: 21000000 },
        queried: ['colibri'],
        agreed: ['colibri'],
      },
    });
    const url = `ipfs://${ENS_NAME}/`;
    await serveFixture(harness, url, { roots: CID_A });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await addDapp(window, url);
    expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
      reference: `ipfs:${CID_A}`,
    });
    await navigate(window, 'freedom://dapps');
    const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
    await expect(dappsPage.locator('[data-test="dapp-tile"] .dp-tile-key')).toHaveText(ENS_NAME);
  });

  test('minSpecVersion above the host: a marker on the sheet, the tile and the Info row; nothing is blocked (§4.2)', async ({
    electronApp,
    window,
    harness,
  }) => {
    const url = `ipfs://${CID_B}/`;
    await serveFixture(harness, url, { roots: CID_B, minSpecVersion: '99' });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await evalInGuest(
      window,
      url,
      'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code); "sent"'
    );
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    // No release this build knows of has specification 99: the marker falls
    // back to the specification's number (the release form is unit-tested).
    await expect(window.locator('[data-test="dapp-sheet-warnings"] .dapps-warn-line')).toHaveText([
      'This dApp is not signed by its author.',
      'Requires Freedom BrowserSpec v99.',
    ]);
    // The sheet also shows the manifest description, as author text (N12).
    await expect(window.locator('[data-test="dapp-sheet-description"]')).toBeVisible();
    await expect(window.locator('[data-test="dapp-sheet-description"]')).toHaveClass(
      /dapps-author-text/
    );
    await window.locator('#dapp-sheet-approve').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__g')).toBe('ok');
    // Added, and calls run: the host cannot know which would fail.
    const back = await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ name: "v.txt", data: "runs", type: "text/plain" }).then(() => window.dapp.files.readText({ name: "v.txt" }))'
    );
    expect(back).toBe('runs');
    await navigate(window, 'freedom://dapps');
    const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
    // §10.3 as the board has it: no badge, the state is the dot on the icon, named by its label.
    const dot = dappsPage.locator('[data-test="dapp-tile"] .dp-dot');
    await expect(dot).toHaveAttribute('data-state', 'update-freedom');
    await expect(dot).toHaveAttribute('data-colour', 'red');
    await expect(dot).toHaveAttribute('aria-label', 'Update Freedom');
    await dappsPage.locator('[data-test="dapp-tile"]').click();
    await expect(dappsPage.locator('[data-test="dapp-min-spec"]')).toContainText('99 or newer');
    await expect(dappsPage.locator('[data-test="dapp-min-spec"] .dp-tag')).toHaveText(
      'newer than this Freedom'
    );
  });

  test('an added dapp whose build loses its manifest: missing and invalid block calls and show on every surface (§5.6)', async ({
    electronApp,
    window,
    harness,
  }) => {
    const url = `ipns://${IPNS_KEY}/`;
    await serveFixture(harness, url, { roots: CID_A });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await addDapp(window, url);
    expect(await listOwn(window, url)).toBe('resolved');

    // A new root with no manifest at all: `missing`.
    await serveFixture(harness, url, { roots: CID_B, manifest: 'absent' });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await expect.poll(() => listOwn(window, url), { timeout: 15000 }).toBe('4100 no_manifest');
    // SPEC §10.1: red, with the exact label, its helper line and Review.
    await expect(window.locator('#dapps-banner-state')).toHaveText('Error reading this dApp');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-colour', 'red');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-colour', 'red');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('aria-label', 'Error reading this dApp');
    await expect(window.locator('#dapps-banner-help')).toHaveText('Review the update that failed.');
    await expect(window.locator('#dapps-banner-go')).toHaveAttribute('aria-label', 'Review');
    await expect(window.locator('#dapps-banner-go')).toHaveAttribute('data-action', 'review');
    await navigate(window, 'freedom://dapps');
    const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
    const dot = dappsPage.locator('[data-test="dapp-tile"] .dp-dot');
    await expect(dot).toHaveAttribute('data-state', 'error-reading');
    await expect(dot).toHaveAttribute('data-colour', 'red');
    await expect(dot).toHaveAttribute('aria-label', 'Error reading this dApp');
    await dappsPage.locator('[data-test="dapp-tile"]').click();
    await expect(dappsPage.locator('#d-pending')).toContainText('no valid manifest');
    // Blocked: Launch and Pause are disabled, the permissions and Agent control greyed and inert.
    await expect(dappsPage.locator('#d-launch')).toBeDisabled();
    await expect(dappsPage.locator('#d-pause')).toBeDisabled();
    await expect(dappsPage.locator('#d-permissions')).toHaveClass(/dp-blocked/);
    await expect(dappsPage.locator('#d-permissions')).toHaveAttribute('inert', '');
    await expect(dappsPage.locator('[data-test="dapp-agent-control-row"]')).toHaveAttribute('inert', '');
    // Acknowledging the notice keeps the record and changes nothing about the block.
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await window.locator('#dapp-indicator').click();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Update failed');
    // Back leaves it unanswered; the banner's Review opens it again (§10.1).
    await window.locator('[data-test="dapp-sheet-back"]').click();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
    await expect(window.locator('#dapps-banner-go')).toBeVisible();
    await window.locator('#dapps-banner-go').click();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Update failed');
    // The header shows the build the user last approved.
    await expect(window.locator('[data-test="dapp-sheet-version"]')).toHaveText('v1.0.0');
    await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText(
      'has an update that can’t be read…'
    );
    await expect(window.locator('[data-test="dapp-notice-error"]')).toHaveText(
      'This dApp was updated, but the new build has no manifest. The dApp is blocked until its author publishes a valid build.'
    );
    await expect(window.locator('[data-test="dapp-notice-facts"] .dapps-kv-row')).toHaveText([
      'ActionUpdate dApp (failed)',
      'Version1.0.0 → unknown',
      /^Build/,
      'PermissionsPaused',
      'Auto-approveRevoked',
    ]);
    // Two buttons: Settings opens the details page in a new tab; OK acknowledges.
    await expect(window.locator('#dapp-sheet-reject')).toHaveText('Settings');
    await expect(window.locator('#dapp-sheet-reject svg')).toHaveCount(1);
    await expect(window.locator('#dapp-sheet-approve')).toHaveText('OK');
    await window.locator('#dapp-sheet-approve').click();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
    expect(await listOwn(window, url)).toBe('4100 no_manifest');
    expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
      version: '1.0.0',
      reference: `ipfs:${CID_A}`,
    });

    // A build whose manifest does not parse: `invalid`.
    await serveFixture(harness, url, { roots: CID_B, manifest: 'invalid' });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await expect.poll(() => listOwn(window, url), { timeout: 15000 }).toBe('4100 no_manifest');
    await expect(window.locator('#dapps-banner-state')).toHaveText('Error reading this dApp');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-colour', 'red');
    await navigate(window, 'freedom://dapps');
    const dappsPage2 = await pageFor(electronApp, '/pages/dapps.html');
    await expect(dappsPage2.locator('[data-test="dapp-tile"] .dp-dot')).toHaveAttribute(
      'aria-label',
      'Error reading this dApp'
    );

    // The recorded build again: the recorded manifest serves, calls run.
    await serveFixture(harness, url, { roots: CID_A });
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await expect.poll(() => listOwn(window, url), { timeout: 15000 }).toBe('resolved');
  });
});
