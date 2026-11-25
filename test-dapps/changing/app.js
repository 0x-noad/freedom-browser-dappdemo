// The update notice and its relatives (SPEC.md §5): the guide switches this
// dapp's manifest, a reload raises what the browser shows.
(function () {
  const dapp = window.dapp;
  const { group, line } = window.lab;
  const show = () =>
    fetch('/freedom-manifest.json', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) return 'missing';
        const text = await r.text();
        try {
          const m = JSON.parse(text);
          return `version ${m.version}, asks for ${Object.entries(m.capabilities || {})
            .flatMap(([p, c]) => Object.keys(c).map((n) => `${p}:${n}`))
            .join(', ')}`;
        } catch {
          return 'not JSON';
        }
      })
      .then((t) => {
        document.querySelector('#manifest').textContent = t;
      });
  show();
  if (!dapp) {
    document.querySelector('#detect').innerHTML = '<b>window.dapp is absent.</b>';
    return;
  }
  document.querySelector('#detect').innerHTML = '<code>window.dapp</code> present.';
  const WANT = ['safe:store', 'files:own', 'swarm:publish'];
  group('Access', [
    {
      label: 'Request',
      id: 'req',
      run: () =>
        dapp
          .requestCapabilities({ capabilities: WANT.map((id) => ({ id })) })
          .then((g) => g.capabilities.map((c) => c.id).join(', ')),
    },
    { label: 'What do I hold?', run: () => dapp.getCapabilities() },
    { label: 'Manifest as the browser sees it', run: () => dapp.getManifest() },
  ]);
  group('Data to carry across updates', [
    {
      label: 'Store a file and a value',
      id: 'store',
      run: async () => {
        await dapp.files.write({
          name: 'kept.txt',
          data: 'kept across updates',
          type: 'text/plain',
          visibility: 'private',
        });
        await dapp.safe.set({ key: 'kept', value: 'kept across updates' });
        return 'stored';
      },
    },
    {
      label: 'Read them back',
      run: async () =>
        `${await dapp.files.readText({ name: 'kept.txt' })} / ${(await dapp.safe.get({ key: 'kept' }))?.value ?? 'nothing in the safe'}`,
    },
  ]);
  dapp.on('updatePending', (u) => line(`event updatePending: ${JSON.stringify(u)}`));
  dapp.on('capabilitiesChanged', (g) =>
    line(`event capabilitiesChanged: ${g.capabilities.map((c) => c.id).join(', ') || 'nothing'}`)
  );
})();
