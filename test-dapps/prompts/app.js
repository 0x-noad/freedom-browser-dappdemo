// Prompt lab: every prompt SPEC.md §10.2 names, one button each. What the
// browser shows is the test; the log below says what the dapp was told.
//
// Every button has an id, and `#run=<id>` in the address presses it once the
// page has loaded (`#run=<id>,<id>` one after the other; _common/lab.js).
// _tools/guide/surfaces.test.js names some of the ids: keep them. The same
// calls, raised on one page with the rest of the pane's surfaces, are the
// Surfaces dApp's (test-dapps/surfaces/).
(function () {
  const dapp = window.dapp;
  const { group, line } = window.lab;
  const $ = (s) => document.querySelector(s);
  if (!dapp) {
    $('#detect').innerHTML =
      '<b>window.dapp is absent.</b> Turn the development realm on and reload.';
    return;
  }
  $('#detect').innerHTML = '<code>window.dapp</code> present.';
  const ids = (list) => ({ capabilities: list.map((id) => ({ id })) });
  const held = (g) => `holds ${g.capabilities.map((c) => c.id).join(', ') || 'nothing'}`;
  const ALL = [
    'safe:store',
    'files:own',
    'files:read',
    'swarm:publish',
    'swarm:feeds',
    'swarm:signing',
    'swarm:messaging',
    'radicle:node',
    'radicle:signing',
  ];
  const rid = fetch('/_common/fixture-rid.json')
    .then((r) => r.json())
    .then((j) => j.rid)
    .catch(() => null);

  group('Consent sheet', [
    {
      label: 'Request files',
      id: 'req-files',
      run: () => dapp.requestCapabilities(ids(['files:own'])).then(held),
    },
    {
      label: 'Request files and safe',
      id: 'req-files-safe',
      run: () => dapp.requestCapabilities(ids(['files:own', 'safe:store'])).then(held),
    },
    {
      label: 'Request everything',
      id: 'req-all',
      run: () => dapp.requestCapabilities(ids(ALL)).then(held),
    },
    {
      label: 'Request one more',
      id: 'req-more',
      hint: 'Gives its last permission up first, so a sheet shows whatever it holds',
      run: () => window.lab.again(dapp, ALL).then(held),
    },
    {
      label: 'Request in 5 s',
      id: 'req-later',
      delay: 5,
      hint: 'Press, then switch to another tab',
      run: () => dapp.requestCapabilities(ids(['files:own', 'files:read'])).then(held),
    },
    {
      label: 'Request twice at once',
      id: 'req-twice',
      hint: 'The second is refused while the first sheet is open',
      run: async () => {
        const first = dapp.requestCapabilities(ids(['files:own', 'files:read']));
        await new Promise((r) => setTimeout(r, 300));
        dapp.requestCapabilities(ids(['files:own'])).then(
          (g) => line(`second request: ${held(g)}`, 'pass'),
          (e) => line(`second request: ${window.lab.error(e)}`, 'fail')
        );
        return first.then(held);
      },
    },
    {
      label: 'Request something not in the manifest',
      id: 'req-unknown',
      run: () => dapp.requestCapabilities(ids(['files:delete-everything'])).then(held),
    },
    {
      label: 'Give everything up',
      id: 'relinquish',
      hint: 'dapp_relinquish',
      run: () => dapp.relinquish().then(() => 'relinquished'),
    },
    { label: 'What do I hold?', id: 'held', run: () => dapp.getCapabilities().then(held) },
  ]);

  group('Safe', [
    {
      label: 'Set a value',
      id: 'safe-set',
      run: () =>
        dapp.safe.set({ key: 'note', value: { text: 'kept in the safe', at: Date.now() } }),
    },
    {
      label: 'Set bytes',
      id: 'safe-bytes',
      run: () => dapp.safe.set({ key: 'keys/secret', value: new Uint8Array([1, 2, 3, 4]) }),
    },
    {
      label: 'Read the value',
      id: 'safe-get',
      run: () => dapp.safe.get({ key: 'note' }).then((r) => r?.value ?? 'nothing there'),
    },
    {
      label: 'Read in 5 s',
      id: 'safe-get-later',
      delay: 5,
      hint: 'Lock the identity, press, then switch tabs',
      run: () => dapp.safe.get({ key: 'note' }).then((r) => r?.value ?? 'nothing there'),
    },
    { label: 'Delete the value', id: 'safe-delete', run: () => dapp.safe.delete({ key: 'note' }) },
    { label: 'Usage', id: 'safe-usage', run: () => dapp.safe.getQuota() },
  ]);

  const S = window.dappSeed;
  const write = (name, make, visibility) => async () => {
    const { data, type } = await make();
    const e = await dapp.files.write({ name, data, type, visibility });
    return `${e.name}, ${e.type}, ${e.size} bytes, ${e.visibility}`;
  };
  group('Files', [
    {
      label: 'Write a shared text',
      id: 'file-text',
      run: write('hello.txt', S.text('Hello from the prompt lab.\n', 'text/plain'), 'shared'),
    },
    {
      label: 'Write a private text',
      id: 'file-private',
      run: write('diary.txt', S.text('Only for this dapp.\n', 'text/plain'), 'private'),
    },
    {
      label: 'Write a picture',
      id: 'file-picture',
      run: write('picture.png', S.png(800, 450, 210, 'lab'), 'shared'),
    },
    {
      label: 'Rename hello.txt',
      id: 'file-rename',
      run: () => dapp.files.rename({ from: 'hello.txt', to: 'hello-again.txt' }),
    },
    {
      label: 'Copy the diary',
      id: 'file-copy',
      run: () => dapp.files.copy({ from: { name: 'diary.txt' }, to: { name: 'diary-copy.txt' } }),
    },
    {
      label: 'Share the diary',
      id: 'file-share',
      run: () => dapp.files.setVisibility({ name: 'diary.txt', visibility: 'shared' }),
    },
    {
      label: 'Make the diary private',
      id: 'file-unshare',
      run: () => dapp.files.setVisibility({ name: 'diary.txt', visibility: 'private' }),
    },
    {
      label: 'Record a publication',
      id: 'file-publication',
      hint: 'A dapp-reported Swarm reference on picture.png',
      run: () =>
        dapp.files.setPublication({ name: 'picture.png', provider: 'swarm', ref: 'ab'.repeat(32) }),
    },
    {
      label: 'Delete the diary',
      id: 'file-delete',
      run: () => dapp.files.delete({ name: 'diary.txt' }),
    },
    {
      label: 'Write over the allowance',
      id: 'file-big',
      hint: 'Set the allowance to 1 KB from the guide first',
      run: write('big.bin', S.bin(64 * 1024), 'private'),
    },
    {
      label: 'Write over it in 5 s',
      id: 'file-big-later',
      delay: 5,
      run: write('big-later.bin', S.bin(64 * 1024), 'private'),
    },
  ]);

  const swarm = window.swarm;
  if (swarm) {
    group('Swarm', [
      { label: 'Connect', id: 'swarm-connect', run: () => swarm.requestAccess() },
      {
        label: 'Publish',
        id: 'swarm-publish',
        run: () =>
          swarm.publishData({ data: `prompt lab ${Date.now()}`, contentType: 'text/plain' }),
      },
      {
        label: 'Publish files',
        id: 'swarm-files',
        run: () => {
          const enc = new TextEncoder();
          return swarm.publishFiles({
            files: [
              {
                path: 'index.html',
                bytes: enc.encode(`<!doctype html><title>Prompt lab</title><p>${Date.now()}</p>`),
                contentType: 'text/html',
              },
              { path: 'notes/a.txt', bytes: enc.encode('a'), contentType: 'text/plain' },
            ],
            indexDocument: 'index.html',
          });
        },
      },
      {
        label: 'Create a feed',
        id: 'swarm-feed-create',
        run: () => swarm.createFeed({ name: 'prompt-lab' }),
      },
      {
        label: 'Write to the feed',
        id: 'swarm-feed-write',
        run: () => swarm.writeFeedEntry({ name: 'prompt-lab', data: `entry ${Date.now()}` }),
      },
      {
        label: 'Sign a chunk',
        id: 'swarm-chunk',
        run: () =>
          swarm.writeSingleOwnerChunk({
            identifier: [...crypto.getRandomValues(new Uint8Array(32))]
              .map((b) => b.toString(16).padStart(2, '0'))
              .join(''),
            data: 'signed by the lab',
          }),
      },
      {
        label: 'Send a message',
        id: 'swarm-message',
        run: () => swarm.sendGsoc({ topic: 'prompt-lab/messages', data: 'ping' }),
      },
    ]);
  }
  const radicle = window.radicle;
  if (radicle) {
    group('Radicle', [
      { label: 'Connect', id: 'radicle-connect', run: () => radicle.requestAccess() },
      {
        label: 'Seed the test repository',
        id: 'radicle-seed',
        run: async () => radicle.seed({ rid: await rid }),
      },
      {
        label: 'Stop seeding it',
        id: 'radicle-unseed',
        run: async () => radicle.unseed({ rid: await rid }),
      },
      {
        label: 'Open an issue',
        id: 'radicle-issue',
        run: async () =>
          radicle.createIssue({
            rid: await rid,
            title: 'Prompt lab',
            description: 'Written from the prompt lab.',
          }),
      },
    ]);
  }

  dapp.on('capabilitiesChanged', (g) =>
    line(`event capabilitiesChanged: ${held(g)}${g.enabled ? '' : ' (paused)'}`)
  );
  dapp.on('identityChanged', (s) => line(`event identityChanged: ${JSON.stringify(s)}`));
  dapp.on('updatePending', (u) => line(`event updatePending: ${JSON.stringify(u)}`));
  dapp.on('providersChanged', () => line('event providersChanged'));
})();
