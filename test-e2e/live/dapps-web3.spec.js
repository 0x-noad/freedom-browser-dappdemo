// Real-network E2E: window.dapp on a web3:// origin (FreedomBrowserDappSpec
// §3.2, §7.14): a contract-hosted application (ERC-8244) read from Ethereum
// mainnet through Freedom's chain-data router.
//
// The page is the example app docs/protocols/onchain-apps.md names. It ships
// no freedom-manifest.json, so it is a plain site on a dapp scheme: window.dapp
// exists with dapp_fetch (web3 only), and anything past the public tier is
// 4100 no_manifest. Environment:
//
//   FREEDOM_LIVE_WEB3_APP   the contract address of an ERC-8244 app on mainnet
//                           (default: the documented example)

const { test, expect } = require('../live-fixtures');

const APP = (process.env.FREEDOM_LIVE_WEB3_APP || '0x00000095643cffa7d9fae407a84dfcb6406456c6')
  .trim()
  .toLowerCase();
const NAVIGATION_TIMEOUT_MS = 90_000;
const PAGE_RENDER_TIMEOUT_MS = 90_000;

// No node is needed: the document comes from the chain-data router.
test.use({
  seedSettings: {
    startAntAtLaunch: false,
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

test.describe('live window.dapp on web3://', () => {
  test('contract-hosted app: window.dapp with dapp_fetch, public tier only, no indicator', async ({
    window,
  }, testInfo) => {
    const input = window.locator('[data-test="address-input"]');
    await input.click();
    await input.fill(`web3://${APP}/`);
    await input.press('Enter');
    // The chrome keeps the standard form; the webview is on the .eip155-1 host.
    await expect(input).toHaveValue(new RegExp(`^web3://${APP}(/.*)?$`, 'i'), {
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    await expect
      .poll(
        () =>
          evalInActiveWebview(
            window,
            '(location.protocol === "web3:" && document.body && document.body.innerText.trim().length > 0) ? location.host : ""'
          ),
        {
          message: 'Waiting for the contract document to render',
          timeout: PAGE_RENDER_TIMEOUT_MS,
          intervals: [1_000, 2_000, 5_000],
        }
      )
      .toBe(`${APP}.eip155-1`);

    const probe = await evalInActiveWebview(
      window,
      `(async () => {
        const out = { dapp: typeof window.dapp, fetch: typeof window.dapp?.fetch };
        out.manifest = await window.dapp.getManifest().then(() => 'resolved', (e) => e.code + ' ' + (e.data && e.data.reason));
        out.request = await window.dapp.requestCapabilities({ capabilities: [{ id: 'files:private' }] }).then(() => 'resolved', (e) => e.code + ' ' + (e.data && e.data.reason));
        out.providers = await window.dapp.getProviders().then((p) => p.providers.map((x) => x.id).sort(), (e) => e.code);
        return out;
      })()`
    );
    testInfo.annotations.push({ type: 'probe', description: JSON.stringify(probe) });
    console.log(`[dapps-web3 live] ${JSON.stringify(probe)}`);

    expect(probe).toMatchObject({
      dapp: 'object',
      fetch: 'function',
      manifest: '4100 no_manifest',
      request: '4100 no_manifest',
    });
    // Public tier works without a manifest.
    expect(Array.isArray(probe.providers)).toBe(true);
    // Not a dapp: no battery in the chrome.
    await expect(window.locator('#dapp-indicator')).toBeHidden();
  });
});
