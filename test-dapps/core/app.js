// Core conformance checks (SPEC.md §3, §4, §6, §7).
(function () {
  const { test, skip, expectError, assert, eq, once, clear } = window.harness;
  const $ = (s) => document.querySelector(s);
  const dapp = window.dapp;
  const detect = $('#detect');
  if (!dapp) {
    detect.innerHTML = '<b>window.dapp is absent.</b>';
  } else {
    detect.innerHTML = `<code>window.dapp</code> present. isFreedomBrowser=<code>${dapp.isFreedomBrowser === true}</code> specVersion=<code>${dapp.specVersion}</code>`;
    for (const id of ['connect', 'run', 'request-radicle', 'request-bad', 'swarm-access', 'relinquish', 'seed']) $('#' + id).disabled = false;
  }
  window.__results = [];
  const record = (name, ok, detail) => window.__results.push({ name, ok, detail });
  const t = async (name, fn) => {
    const r = await test(name, fn);
    record(name, r, '');
    return r;
  };

  $('#connect').onclick = async () => {
    clear();
    await t('dapp_requestCapabilities files:private resolves with the grant', async () => {
      const g = await dapp.requestCapabilities({ capabilities: [{ id: 'files:private' }] });
      assert(g.enabled, 'enabled');
      eq(g.capabilities.map((c) => c.id).join(','), 'files:private', 'ids');
      eq(g.capabilities[0].tier, 'consent', 'tier');
      eq(g.capabilities[0].alwaysAllow, false, 'alwaysAllow false for consent tier');
      return JSON.stringify(g);
    });
  };
  $('#request-radicle').onclick = async () => {
    await t('dapp_requestCapabilities radicle:node (per-call row on the sheet)', async () => {
      const g = await dapp.requestCapabilities({ capabilities: [{ id: 'files:private' }, { id: 'radicle:node' }] });
      return `held: ${g.capabilities.map((c) => `${c.id}${c.alwaysAllow ? '(always)' : ''}`).join(', ')}`;
    });
  };
  $('#request-bad').onclick = async () => {
    await t('a capability outside the manifest is 4100 not_in_manifest, no sheet', () =>
      expectError(4100, 'not_in_manifest', () => dapp.requestCapabilities({ capabilities: [{ id: 'swarm:publish' }] })));
  };
  $('#swarm-access').onclick = async () => {
    await t('shipped swarm_requestAccess from an added dapp with no Swarm row in its manifest is 4100 not_in_manifest, no sheet', async () => {
      if (!window.swarm) throw skip('window.swarm is absent');
      return await expectError(4100, 'not_in_manifest', () => window.swarm.requestAccess());
    });
  };
  $('#seed').onclick = async () => {
    const S = window.dappSeed;
    await S.run(dapp, {
      private: [
        ['save-slot-1.json', S.json({ level: 7, hp: 42, inventory: ['lamp', 'rope', 'key'], savedAt: new Date().toISOString() })],
        ['highscores.csv', S.text('player,score,date\nbasil,12840,2026-11-12\nguest,9910,2026-11-13\n', 'text/csv')],
        ['screenshot.png', S.png(960, 540, 90, 'level 7')],
        ['music.wav', S.wav(3, 330)],
      ],
    }, t);
  };
  $('#relinquish').onclick = async () => {
    await t('dapp_relinquish drops grants and emits capabilitiesChanged', async () => {
      const ev = once(dapp, 'capabilitiesChanged');
      await dapp.relinquish();
      const g = await ev;
      eq(g.capabilities.length, 0, 'empty');
      return 'relinquished';
    });
  };
  $('#run').onclick = async () => { clear(); await run(); };

  async function run() {
    await t('detection: isFreedomBrowser === true, specVersion "1"', async () => {
      eq(dapp.isFreedomBrowser, true, 'isFreedomBrowser'); eq(dapp.specVersion, '1', 'specVersion');
      return 'ok';
    });
    await t('window.dapp is not replaceable', async () => {
      const before = window.dapp;
      try { window.dapp = {}; } catch (e) { /* strict */ }
      assert(window.dapp === before, 'replaced');
      return 'frozen';
    });
    await t('dapp_getProviders: specVersion, host freedom, three providers with methods', async () => {
      const p = await dapp.getProviders();
      eq(p.specVersion, '1', 'specVersion'); eq(p.host, 'freedom', 'host');
      const ids = p.providers.map((x) => x.id).sort().join(',');
      eq(ids, 'files,radicle,swarm', 'ids');
      for (const pr of p.providers) { assert(['available', 'unavailable'].includes(pr.status), 'status'); assert(Array.isArray(pr.methods), 'methods'); assert(typeof pr.version === 'string', 'version'); }
      return p.providers.map((x) => `${x.id}:${x.status}${x.reason ? '(' + x.reason + ')' : ''}`).join(' ');
    });
    await t('dapp_getManifest: version 1.0.0, updatePending false, signed false', async () => {
      const m = await dapp.getManifest();
      eq(m.version, '1.0.0', 'version'); eq(m.updatePending, false, 'pending'); eq(m.signed, false, 'signed');
      return `reference=${m.reference || '(none in dev realm)'}`;
    });
    await t('dapp_getCapabilities returns { enabled, capabilities[] }', async () => {
      const g = await dapp.getCapabilities();
      assert(typeof g.enabled === 'boolean' && Array.isArray(g.capabilities), 'shape');
      return JSON.stringify(g);
    });
    await t('unknown method is 4200', () => expectError(4200, undefined, () => dapp.request({ method: 'dapp_nope' })));
    await t('unknown provider prefix is 4200', () => expectError(4200, undefined, () => dapp.request({ method: 'chain_read' })));
    await t('dapp_fetch is absent off web3://', async () => {
      eq(typeof dapp.fetch, 'undefined', 'sugar absent');
      await expectError(4200, undefined, () => dapp.request({ method: 'dapp_fetch', params: { url: 'ipfs://x' } }));
      return 'absent';
    });
    await t('request without method is -32602', () => expectError(-32602, undefined, () => dapp.request({})));
    await t('dapp_requestCapabilities with non-array is -32602', () => expectError(-32602, undefined, () => dapp.requestCapabilities({ capabilities: 'x' })));
    await t('dapp_cancelJob of an unknown job resolves {}', async () => { const r = await dapp.cancelJob({ jobId: 'none' }); eq(JSON.stringify(r), '{}', 'empty'); return 'ok'; });
    await t('files_getQuota is public', async () => { const q = await dapp.files.getQuota({ root: 'private' }); eq(q.limit, 536870912, 'limit'); return `used=${q.used}`; });

    const held = await dapp.getCapabilities();
    if (!held.capabilities.some((c) => c.id === 'files:private' && c.enabled)) {
      await t('without a grant, files_write is 4100 unauthorized (no prompt)', () =>
        expectError(4100, 'unauthorized', () => dapp.files.write({ root: 'private', name: 'x.txt', data: 'x', type: 'text/plain' })));
      await t('silent reconnect / events need the grant: press Request first', () => { throw skip('no grant'); });
      return;
    }
    await t('silent reconnect: the same request resolves without a sheet (< 1.5 s)', async () => {
      const t0 = performance.now();
      const g = await dapp.requestCapabilities({ capabilities: [{ id: 'files:private' }] });
      const ms = performance.now() - t0;
      assert(ms < 1500, `took ${Math.round(ms)} ms`);
      eq(g.capabilities.length, 1, 'held');
      return `${Math.round(ms)} ms`;
    });
    await t('files:changed event arrives for an own private write after subscribe', async () => {
      await dapp.files.subscribe({ root: 'private' });
      const ev = once(dapp, 'files:changed', (e) => e.name === 'core-event.txt');
      await dapp.files.write({ root: 'private', name: 'core-event.txt', data: 'hi', type: 'text/plain' });
      const e = await ev;
      eq(e.root, 'private', 'root'); assert(['created', 'modified'].includes(e.kind), 'kind');
      await dapp.files.delete({ root: 'private', name: 'core-event.txt' });
      return `kind=${e.kind} cid=${e.cid.slice(0, 12)}…`;
    });
    await t('files_unsubscribe with a bad id is -32602 invalid_subscription', () =>
      expectError(-32602, 'invalid_subscription', () => dapp.files.unsubscribe({ subscriptionId: 'nope' })));
    await t('Blob and ArrayBuffer are accepted as write data (§7.7)', async () => {
      const a = await dapp.files.write({ root: 'private', name: 'blob.txt', data: new Blob(['blob!'], { type: 'text/plain' }), type: 'text/plain' });
      const b = await dapp.files.write({ root: 'private', name: 'ab.txt', data: new TextEncoder().encode('ab!').buffer, type: 'text/plain' });
      eq(await dapp.files.readText({ root: 'private', name: 'blob.txt' }), 'blob!', 'blob');
      eq(await dapp.files.readText({ root: 'private', name: 'ab.txt' }), 'ab!', 'arraybuffer');
      await dapp.files.delete({ root: 'private', name: 'blob.txt' }); await dapp.files.delete({ root: 'private', name: 'ab.txt' });
      return `${a.size} + ${b.size} bytes`;
    });
    await t('shared root without read-shared is 4100 unauthorized', () =>
      expectError(4100, 'unauthorized', () => dapp.files.list({ root: 'shared' })));
  }
})();
