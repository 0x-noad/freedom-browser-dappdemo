// Swarm provider conformance checks. Mirrors providers/swarm.md §11.
// window.swarm is the shipped provider; window.dapp carries the unified grant.
(function () {
  const { test, skip, expectError, assert, eq, once, clear } = window.harness;
  const $ = (s) => document.querySelector(s);
  const dapp = window.dapp, swarm = window.swarm;

  const detect = $('#detect');
  if (!dapp) {
    detect.innerHTML = '<b>window.dapp is absent.</b> Not a dapp scheme, dev realm off, or this host does not implement the specification yet.';
  } else if (!swarm) {
    detect.innerHTML = '<b>window.swarm is absent.</b> This host has no Swarm provider.';
  } else {
    detect.innerHTML = `window.dapp and window.swarm present. swarm.isFreedomBrowser=<code>${swarm.isFreedomBrowser === true}</code>`;
    for (const id of ['connect', 'run', 'access', 'seed']) $('#' + id).disabled = false;
  }

  const WANT = [{ id: 'files:private' }, { id: 'swarm:publish' }, { id: 'swarm:feeds' }, { id: 'swarm:signing' }, { id: 'swarm:messaging' }];

  $('#connect').onclick = async () => {
    clear();
    await test('dapp_requestCapabilities with files:private and the four Swarm rows', async () => {
      const g = await dapp.requestCapabilities({ capabilities: WANT });
      const ids = g.capabilities.map((c) => c.id).sort();
      return `granted: ${ids.join(', ')}; alwaysAllow: ${g.capabilities.filter((c) => c.alwaysAllow).map((c) => c.id).join(', ') || 'none'}`;
    });
  };

  $('#run').onclick = async () => { clear(); await run(); };
  $('#seed').onclick = async () => {
    const S = window.dappSeed;
    await S.run(dapp, {
      private: [
        ['draft-post.md', S.text('# Hello Swarm\n\nA draft waiting to be published.\n', 'text/markdown')],
        ['hero.png', S.png(1200, 630, 160, 'hero')],
        ['feed-config.json', S.json({ topic: 'spec-check', updates: 3, lastPublished: null })],
        ['site.zip.bin', S.bin(640 * 1024)],
      ],
    }, test);
  };
  $('#access').onclick = async () => {
    await test('swarm_requestAccess on its own: at once with a Swarm row held; the unified sheet (never the connect prompt) without one', async () => {
      const t0 = performance.now();
      try {
        const r = await swarm.requestAccess();
        return `connected=${r.connected} origin=${r.origin} in ${Math.round(performance.now() - t0)} ms`;
      } catch (e) {
        return `rejected ${e.code} ${e.data && e.data.reason ? e.data.reason : ''} after ${Math.round(performance.now() - t0)} ms (${e.message})`;
      }
    });
  };

  async function run() {
    const held = await dapp.getCapabilities().catch(() => ({ capabilities: [] }));
    const has = (id) => held.capabilities.some((c) => c.id === id && c.enabled);
    if (!held.capabilities.length) {
      await test('(press “Request capabilities” first)', () => { throw skip('no grant'); });
      return;
    }

    await test('dapp_getProviders lists swarm with surface-as-shipped status', async () => {
      const p = await dapp.getProviders();
      const s = p.providers.find((x) => x.id === 'swarm');
      assert(s, 'swarm provider missing');
      return `status=${s.status} version=${s.version}`;
    });

    await test('swarm_requestAccess resolves at once (no second prompt) after the unified grant', async () => {
      const t0 = performance.now();
      const r = await swarm.requestAccess();
      const ms = Math.round(performance.now() - t0);
      assert(r.connected === true, 'connected');
      if (ms > 1500) throw skip(`took ${ms} ms; a prompt probably appeared: check manually`);
      return `connected in ${ms} ms; origin=${r.origin}`;
    });

    let canPublish = false;
    await test('swarm_getCapabilities reports canPublish or a node reason', async () => {
      const c = await swarm.getCapabilities();
      canPublish = c.canPublish === true;
      if (!canPublish) throw skip(`node not ready to publish: ${c.reason}`);
      return `canPublish; limits.maxDataBytes=${c.limits.maxDataBytes}`;
    });
    // Publishing, feed writes and GSOC sends all spend postage: on a node
    // without a usable batch they are skipped rather than failed.
    const needsPostage = () => { if (!canPublish) throw skip('node cannot publish: no usable postage batch'); };

    let published = null;
    let chunkRef = null;
    let feedId = null;
    if (has('swarm:publish') && has('files:private')) {
      await test('publication record: swarm_publishData of a stored file’s bytes writes publications.swarm (verified: true)', async () => {
        needsPostage();
        const data = `spec-check ${Date.now()}`;
        const w = await dapp.files.write({ root: 'private', name: 'published.txt', data, type: 'text/plain' });
        await dapp.files.subscribe({ root: 'private' });
        const ev = once(dapp, 'files:changed', (e) => e.kind === 'published' && e.name === 'published.txt', 300000);
        const r = await swarm.publishData({ data, contentType: 'text/plain', name: 'spec-check' });
        published = r;
        const e = await ev;
        eq(e.publication.provider, 'swarm', 'provider');
        eq(e.publication.ref, r.reference, 'reference recorded on the file');
        eq(e.publication.verified, true, 'verified');
        const s = await dapp.files.stat({ root: 'private', name: 'published.txt' });
        eq(s.location, 'published', 'location'); eq(s.publications.swarm.ref, r.reference, 'record on stat'); eq(s.cid, w.cid, 'cid unchanged');
        return `bzz://${r.reference.slice(0, 12)}…`;
      });

      // swarm_publishData uploads a single-file manifest (so the reference is
      // browsable as bzz://<reference>/); the bytes behind it come back
      // through the host's bzz: handler, not through swarm_readData, which is
      // the raw-bytes counterpart of GET /bytes and would return the manifest.
      await test('the published reference serves the bytes as bzz://<reference>/ (publishData uploads a manifest)', async () => {
        if (!published) throw skip('nothing published');
        let res;
        try { res = await fetch(`bzz://${published.reference}/`); }
        catch (e) { throw skip(`cross-origin bzz fetch refused: ${e.message}`); }
        assert(res.ok, `HTTP ${res.status}`);
        const text = await res.text();
        assert(text.startsWith('spec-check'), 'bytes');
        return `${text.length} bytes, ${res.headers.get('content-type')}`;
      });

      await test('swarm_readData returns raw bytes (swarm_publishChunk → readData round-trip, public tier, base64 as shipped)', async () => {
        needsPostage();
        const data = `raw-check ${Date.now()}`;
        const { reference } = await swarm.publishChunk({ data });
        chunkRef = reference;
        const r = await swarm.readData({ reference });
        eq(r.encoding, 'base64', 'encoding'); eq(atob(r.data), data, 'bytes');
        return `${atob(r.data).length} bytes from ${reference.slice(0, 12)}…`;
      });

      await test('swarm_readChunk returns the chunk’s payload and span (public tier)', async () => {
        if (!chunkRef) throw skip('nothing published as a chunk');
        const c = await swarm.readChunk({ reference: chunkRef });
        eq(c.encoding, 'base64', 'encoding'); assert(atob(c.data).startsWith('raw-check'), 'payload');
        return `span=${JSON.stringify(c.span)}`;
      });

      await test('swarm_publishFiles publishes a collection with an index document (per-call prompt); swarm_getUploadStatus reports its tag', async () => {
        needsPostage();
        const enc = new TextEncoder();
        const r = await swarm.publishFiles({
          files: [
            { path: 'index.html', bytes: enc.encode(`<!doctype html><title>spec-check</title><p>files ${Date.now()}</p>`), contentType: 'text/html' },
            { path: 'data/a.txt', bytes: enc.encode('a'), contentType: 'text/plain' },
          ],
          indexDocument: 'index.html',
        });
        assert(/^[0-9a-f]{64}$/.test(r.reference), 'reference');
        let served = 'not fetched';
        try { const res = await fetch(`bzz://${r.reference}/`); served = res.ok ? 'index served' : `HTTP ${res.status}`; }
        catch (e) { served = `fetch refused: ${e.message}`; }
        let status = 'no tag returned';
        if (r.tagUid) { const st = await swarm.getUploadStatus({ tagUid: r.tagUid }); status = `tag ${r.tagUid}: ${JSON.stringify(st).slice(0, 60)}`; }
        return `bzz://${r.reference.slice(0, 12)}… ${served}; ${status}`;
      });
    }

    if (has('swarm:feeds')) {
      await test('swarm_createFeed + writeFeedEntry + readFeedEntry round-trip', async () => {
        needsPostage();
        const f = await swarm.createFeed({ name: 'spec-check' });
        feedId = f.feedId;
        const { index } = await swarm.writeFeedEntry({ name: 'spec-check', data: 'entry ' + Date.now() });
        const e = await swarm.readFeedEntry({ name: 'spec-check' });
        eq(e.index, index, 'latest index');
        return `feedId=${f.feedId} identity=${f.identityMode} index=${index}`;
      });

      await test('swarm_updateFeed points the feed at a published reference (per-call prompt); readFeedEntry sees the next index', async () => {
        needsPostage();
        if (!feedId || !chunkRef) throw skip('no feed or no reference to point at');
        const before = await swarm.readFeedEntry({ name: 'spec-check' });
        const u = await swarm.updateFeed({ feedId, reference: chunkRef });
        const after = await swarm.readFeedEntry({ name: 'spec-check' });
        assert(after.index > before.index, `index advanced (${before.index} → ${after.index})`);
        return `index ${before.index} → ${after.index}${u && u.index !== undefined ? ` (updateFeed said ${u.index})` : ''}`;
      });
    }

    if (has('swarm:signing')) {
      await test('swarm_getSigningIdentity returns an owner and identity mode', async () => {
        const i = await swarm.getSigningIdentity();
        assert(/^0x[0-9a-fA-F]{40}$/.test(i.owner), 'owner address');
        return `${i.identityMode} ${i.owner.slice(0, 10)}…`;
      });

      await test('swarm_writeSingleOwnerChunk signs a chunk with the app-scoped identity (per-call prompt); swarm_readSingleOwnerChunk reads it back (public)', async () => {
        needsPostage();
        const identifier = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
        const data = 'soc-check ' + Date.now();
        const w = await swarm.writeSingleOwnerChunk({ identifier, data });
        assert(/^[0-9a-f]{64}$/.test(w.reference), 'reference');
        const r = await swarm.readSingleOwnerChunk({ owner: w.owner, identifier });
        eq(atob(r.data), data, 'payload');
        eq(String(r.owner).toLowerCase(), String(w.owner).toLowerCase(), 'owner');
        return `${w.reference.slice(0, 12)}… owner ${String(w.owner).slice(0, 10)}…`;
      });
    }

    if (has('swarm:messaging')) {
      await test('swarm_subscribe (gsoc) then swarm_sendGsoc delivers a message event', async () => {
        needsPostage();
        const topic = 'freedom-dapp-spec/check/' + Math.random().toString(36).slice(2);
        const sub = await swarm.subscribe({ kind: 'gsoc', topic });
        // A GSOC message reaches the subscriber through the network, not the
        // local node: on a light node one send is not always delivered within
        // a minute, so send again (each send is its own prompt) up to three
        // times within 120 s, as a dapp that cares about delivery would.
        let got = null;
        const handler = (m) => { if (m.subscription === sub.subscriptionId && !got) got = m; };
        swarm.on('message', handler);
        let sends = 0;
        const deadline = Date.now() + 120000;
        while (!got && sends < 3 && Date.now() < deadline) {
          await swarm.sendGsoc({ topic, data: 'ping' });
          sends++;
          const until = Math.min(deadline, Date.now() + 40000);
          while (!got && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
        }
        swarm.removeListener?.('message', handler);
        if (!got) throw new Error(`no message within 120 s (${sends} sends)`);
        eq(atob(got.result.data), 'ping', 'payload');
        await swarm.unsubscribe({ subscriptionId: sub.subscriptionId });
        return `key=${sub.key.slice(0, 12)}… after ${sends} send(s)`;
      });
    }

    await test('a Swarm method without its row rejects 4100 (revoke swarm:messaging on the details page, then re-run to see this pass)', async () => {
      if (has('swarm:messaging')) throw skip('swarm:messaging is held');
      return await expectError(4100, undefined, () => swarm.getMessagingIdentity());
    });
  }
})();
