// IPFS / IPNS conformance checks (SPEC.md §3.2, §5.1, §5.2, §7).
(function () {
  const { test, skip, expectError, assert, eq, once, clear } = window.harness;
  const $ = (s) => document.querySelector(s);
  const dapp = window.dapp;
  const detect = $('#detect');
  const scheme = location.protocol.replace(/:$/, '');
  const host = location.hostname;
  const isName = /\.(eth|box|wei|gwei|tez)$/i.test(host);
  // SPEC §3.2: a name host keys as the bare name; a raw reference as scheme://reference.
  const expectedKey = isName ? host.toLowerCase() : `${scheme}://${host}`;
  $('#origin').innerHTML = `origin <code>${location.origin}</code> · expected key <code>${expectedKey}</code>`;
  if (!dapp) {
    detect.innerHTML = '<b>window.dapp is absent.</b>';
  } else {
    detect.innerHTML = `<code>window.dapp</code> present. isFreedomBrowser=<code>${dapp.isFreedomBrowser === true}</code> specVersion=<code>${dapp.specVersion}</code>`;
    for (const id of ['connect', 'run', 'relinquish']) $('#' + id).disabled = false;
  }
  window.__results = [];
  const t = async (name, fn) => {
    const r = await test(name, fn);
    window.__results.push({ name, ok: r });
    return r;
  };

  $('#connect').onclick = async () => {
    clear();
    await t('dapp_requestCapabilities files:private resolves with the grant', async () => {
      const g = await dapp.requestCapabilities({ capabilities: [{ id: 'files:private' }] });
      assert(g.enabled, 'enabled');
      eq(g.capabilities.map((c) => c.id).join(','), 'files:private', 'ids');
      return JSON.stringify(g);
    });
  };
  $('#relinquish').onclick = async () => {
    await t('dapp_relinquish drops grants', async () => { await dapp.relinquish(); return 'relinquished'; });
  };
  $('#run').onclick = async () => { clear(); await run(); };

  async function run() {
    await t('detection on a content-addressed origin', async () => {
      eq(dapp.isFreedomBrowser, true, 'isFreedomBrowser'); eq(dapp.specVersion, '1', 'specVersion');
      return `${scheme}://${host}`;
    });
    await t('dapp_getManifest: version, signed false, reference form (§5.1)', async () => {
      const m = await dapp.getManifest();
      assert(typeof m.version === 'string' && m.version, 'version');
      eq(m.signed, false, 'signed');
      if (scheme === 'ipfs' && !isName) {
        eq(m.reference, `ipfs:${host.toLowerCase()}`, 'raw CID origin: reference is the origin CID');
      } else if (m.reference) {
        assert(/^ipfs:[a-z0-9]+$/.test(m.reference), `reference ${m.reference} is not ipfs:<cid>`);
      }
      window.__reference = m.reference;
      return `reference=${m.reference || '(unavailable)'} updatePending=${m.updatePending}`;
    });
    await t('dapp_fetch is absent off web3://', async () => {
      await expectError(4200, undefined, () => dapp.request({ method: 'dapp_fetch', params: { url: 'ipfs://x' } }));
      return 'absent';
    });
    const held = await dapp.getCapabilities();
    if (!held.capabilities.some((c) => c.id === 'files:private' && c.enabled)) {
      await t('without a grant, files_write is 4100 unauthorized (no prompt)', () =>
        expectError(4100, 'unauthorized', () => dapp.files.write({ root: 'private', name: 'x.txt', data: 'x', type: 'text/plain' })));
      await t('silent reconnect / events need the grant: press Request first', () => { throw skip('no grant'); });
      return;
    }
    await t('silent reconnect: the same request resolves without a sheet (< 1.5 s)', async () => {
      const t0 = performance.now();
      await dapp.requestCapabilities({ capabilities: [{ id: 'files:private' }] });
      const ms = performance.now() - t0;
      assert(ms < 1500, `took ${Math.round(ms)} ms`);
      return `${Math.round(ms)} ms`;
    });
    await t('private folder is keyed by the dapp key: write, read back, event, delete', async () => {
      await dapp.files.subscribe({ root: 'private' });
      const ev = once(dapp, 'files:changed', (e) => e.name === 'ipfs-check.txt');
      const w = await dapp.files.write({ root: 'private', name: 'ipfs-check.txt', data: `hello from ${expectedKey}`, type: 'text/plain' });
      const e = await ev;
      eq(await dapp.files.readText({ root: 'private', name: 'ipfs-check.txt' }), `hello from ${expectedKey}`, 'read back');
      await dapp.files.delete({ root: 'private', name: 'ipfs-check.txt' });
      return `cid=${w.cid.slice(0, 16)}… event=${e.kind}`;
    });
  }
})();
