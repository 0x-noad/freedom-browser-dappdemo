// A second dapp holding files:read (providers/files.md §4): lists shared files
// by type, reads one, copies one, and hears of changes.
(function () {
  const dapp = window.dapp;
  const { group, line } = window.lab;
  if (!dapp) {
    document.querySelector('#detect').innerHTML = '<b>window.dapp is absent.</b>';
    return;
  }
  document.querySelector('#detect').innerHTML = '<code>window.dapp</code> present.';
  const TYPES = ['text/*', 'image/*', 'application/json', 'audio/*'];
  const list = () => dapp.files.list({ types: TYPES });
  const first = async () => {
    const { items } = await list();
    const other = items.find((i) => !i.own && i.author !== 'self' && i.type.startsWith('text/'));
    if (!other) throw new Error('no shared text file from another author yet');
    return other;
  };
  group('Access', [
    {
      label: 'Request',
      id: 'req',
      run: () =>
        dapp
          .requestCapabilities({ capabilities: [{ id: 'files:own' }, { id: 'files:read' }] })
          .then((g) => g.capabilities.map((c) => c.id).join(', ')),
    },
    { label: 'Give everything up', run: () => dapp.relinquish().then(() => 'relinquished') },
  ]);
  group('Shared files', [
    {
      label: 'List',
      id: 'list',
      run: async () => {
        const { items } = await list();
        for (const i of items) line(`${i.author}  ${i.name}  ${i.type}  ${i.size} bytes`);
        return `${items.length} shared file(s)`;
      },
    },
    {
      label: 'Read the first text',
      run: async () => {
        const f = await first();
        return `${f.author}/${f.name}: ${await dapp.files.readText({ author: f.author, name: f.name })}`;
      },
    },
    {
      label: 'Copy it here',
      run: async () => {
        const f = await first();
        return dapp.files.copy({
          from: { author: f.author, name: f.name },
          to: { name: `copy of ${f.name}` },
        });
      },
    },
    {
      label: 'Watch for changes',
      run: async () => {
        await dapp.files.subscribe({ types: TYPES });
        return 'watching';
      },
    },
  ]);
  dapp.on('files:changed', (e) => line(`event files:changed: ${e.kind} ${e.author}/${e.name}`));
})();
