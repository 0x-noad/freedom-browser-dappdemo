// Surfaces, as data: every sheet, notice, prompt and banner state of the
// dApps pane as one button, each acting on this dApp itself, in this tab.
// Read by index.html as a script (app.js runs the steps) and by
// _tools/guide/surfaces.test.js as a module, which fails when a pane case of
// UI_INVENTORY (guide/steps.js) has neither a button here nor a line in
// NO_BUTTON, or when a button names an action, a manifest or a call that
// does not exist.
//
// A button is { id, label, see, covers, steps } with, where they apply,
//   state     the row of the banner's table it shows (src/main/dapps/dapp-state.js)
//   gesture   its call must follow the press in the same document (the
//             storage prompt, providers/files.md §8.8), so nothing reloads
//   needs     the local network it cannot do without
//   disabled  why it cannot be shown at all (then it has no steps)
// A step is one of
//   { ready: 'added' | 'not-added' | 'keep' }
//                         the launcher puts this dApp where a button starts
//                         from: its own manifest served, no hold, no budget
//                         spent, and added with everything, or not added
//   { manifest: name }    serves another manifest of this dApp
//                         (_tools/guide/variants.js), reloads this page in
//                         place and goes on with the next step
//   { restart: null | 'aside' | 'back' }
//                         restarts Freedom onto this page (the identity set
//                         aside, or brought back, while it is down) and goes on
//   { ctl: action, args } one action of the launcher (_tools/guide/control.js),
//                         on this dApp
//   { open: address }     one of Freedom's own pages, in a new tab;
//                         'details' is this dApp's details page
//   { call: name, background, as } one call of CALLS; its answer is the status
//                         line (`as` is added to its name there).
//                         `background` goes on without waiting for it
//   { wait: ms } { say: text }

(function (root, factory) {
  const value = factory();
  if (typeof module === 'object' && module.exports) module.exports = value;
  else root.surfacesPage = value;
})(typeof self !== 'undefined' ? self : this, function () {
  const LABEL = 'surfaces';
  const GiB = 1024 * 1024 * 1024;
  /** Every permission of this dApp's own manifest. */
  const ALL = [
    'safe:store',
    'files:own',
    'swarm:publish',
    'swarm:feeds',
    'swarm:signing',
    'swarm:messaging',
    'radicle:node',
    'radicle:signing',
  ];

  const ids = (list) => ({ capabilities: list.map((id) => ({ id })) });
  const held = (g) => `holds ${g.capabilities.map((c) => c.id).join(', ') || 'nothing'}`;
  /**
   * Asks for everything so that a sheet shows whatever is held: a request for
   * exactly what is held is answered without one, so the last permission is
   * given up first.
   */
  async function oneMore(dapp) {
    const last = ALL[ALL.length - 1];
    const now = await dapp.getCapabilities();
    if (now.capabilities.some((c) => c.id === last))
      await dapp.relinquish({ capabilities: [last] });
    return dapp.requestCapabilities(ids(ALL)).then(held);
  }
  const write = (name, text, visibility) => async (e) => {
    const f = await e.dapp.files.write({ name, data: text, type: 'text/plain', visibility });
    return `${f.name}, ${f.size} bytes, ${f.visibility}`;
  };
  const need = (provider, name) => {
    if (!provider) throw new Error(`window.${name} is absent`);
    return provider;
  };
  const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

  /** What a button asks of the browser. `e` is { dapp, swarm, radicle, rid(), line(text, cls) }. */
  const CALLS = {
    'req-all': (e) => e.dapp.requestCapabilities(ids(ALL)).then(held),
    'req-more': (e) => oneMore(e.dapp),
    'req-twice': async (e) => {
      const first = oneMore(e.dapp);
      await new Promise((r) => setTimeout(r, 400));
      await e.dapp.requestCapabilities(ids(['files:own'])).then(
        (g) => e.line(`the second request: ${held(g)}`, 'pass'),
        (err) => e.line(`the second request: ${e.error(err)}`, 'fail')
      );
      return first;
    },
    'safe-set': (e) =>
      e.dapp.safe.set({ key: 'note', value: { text: 'kept in the safe', at: Date.now() } }),
    'safe-get': (e) => e.dapp.safe.get({ key: 'note' }).then((r) => r?.value ?? 'nothing there'),
    'file-shared': write('hello.txt', 'Hello from Surfaces.\n', 'shared'),
    'file-private': write('diary.txt', 'Only for this dApp.\n', 'private'),
    // What the Agent's other file prompts act on: hello.txt, written just before.
    'file-copy': async (e) => {
      const f = await e.dapp.files.copy({
        from: { name: 'hello.txt' },
        to: { name: `hello-copy-${Date.now() % 100000}.txt` },
      });
      return `copied to ${f.name}`;
    },
    'file-rename': async (e) => {
      const f = await e.dapp.files.rename({
        from: 'hello.txt',
        to: `hello-${Date.now() % 100000}.txt`,
      });
      return `renamed to ${f.name}`;
    },
    'file-delete': async (e) => {
      await e.dapp.files.delete({ name: 'hello.txt' });
      return 'hello.txt deleted';
    },
    'file-visibility': async (e) => {
      const f = await e.dapp.files.setVisibility({ name: 'hello.txt', visibility: 'private' });
      return `${f.name} is ${f.visibility}`;
    },
    'file-big': async (e) => {
      const data = new Uint8Array(64 * 1024);
      const f = await e.dapp.files.write({
        name: 'big.bin',
        data,
        type: 'application/octet-stream',
        visibility: 'private',
      });
      return `${f.name}, ${f.size} bytes`;
    },
    /** Something for the Remove sheet to list: a Safe value, a private and a shared file. */
    fill: async (e) => {
      const done = [];
      for (const name of ['file-private', 'file-shared', 'safe-set'])
        await CALLS[name](e).then(
          () => done.push(name),
          () => {}
        );
      return `wrote ${done.join(', ') || 'nothing'}`;
    },
    // A connect asks only while the provider has no row left: all of them are given up first.
    'swarm-connect': async (e) => {
      await e.dapp.relinquish({ capabilities: ALL.filter((id) => id.startsWith('swarm:')) });
      return need(e.swarm, 'swarm').requestAccess();
    },
    'swarm-publish': (e) =>
      need(e.swarm, 'swarm').publishData({
        data: `surfaces ${Date.now()}`,
        contentType: 'text/plain',
      }),
    'swarm-files': (e) => {
      const enc = new TextEncoder();
      return need(e.swarm, 'swarm').publishFiles({
        files: [
          {
            path: 'index.html',
            bytes: enc.encode(`<!doctype html><title>Surfaces</title><p>${Date.now()}</p>`),
            contentType: 'text/html',
          },
          { path: 'notes/a.txt', bytes: enc.encode('a'), contentType: 'text/plain' },
        ],
        indexDocument: 'index.html',
      });
    },
    'swarm-feed-create': (e) => need(e.swarm, 'swarm').createFeed({ name: 'surfaces' }),
    'swarm-feed-write': (e) =>
      need(e.swarm, 'swarm').writeFeedEntry({ name: 'surfaces', data: `entry ${Date.now()}` }),
    'swarm-chunk': (e) =>
      need(e.swarm, 'swarm').writeSingleOwnerChunk({
        identifier: hex(crypto.getRandomValues(new Uint8Array(32))),
        data: 'signed by Surfaces',
      }),
    'swarm-message': (e) =>
      need(e.swarm, 'swarm').sendGsoc({ topic: 'surfaces/messages', data: 'ping' }),
    'radicle-connect': async (e) => {
      await e.dapp.relinquish({ capabilities: ALL.filter((id) => id.startsWith('radicle:')) });
      return need(e.radicle, 'radicle').requestAccess();
    },
    'radicle-seed': async (e) => need(e.radicle, 'radicle').seed({ rid: await e.rid() }),
    'radicle-unseed': async (e) => need(e.radicle, 'radicle').unseed({ rid: await e.rid() }),
    'radicle-issue': async (e) =>
      need(e.radicle, 'radicle').createIssue({
        rid: await e.rid(),
        title: 'Surfaces',
        description: 'Written from the Surfaces dApp.',
      }),
  };

  const ADDED = { ready: 'added' };
  const NOT_ADDED = { ready: 'not-added' };
  const HOLD = { ctl: 'custody', args: { held: true } };
  const RELEASE = { ctl: 'custody', args: { held: false } };
  /** Presses the dApp label, which opens the notice that waits. */
  const REVIEW = { ctl: 'review' };
  /** Opens the sidebar on its dApps tab; Freedom starts with it closed. */
  const PANE = { ctl: 'show-pane' };
  const page = (id, label, address, see) => ({
    id,
    label,
    see,
    covers: [],
    steps: [{ open: address }],
  });
  /** A first sheet over another manifest of this dApp. */
  const edge = (id, label, manifest, see, covers) => ({
    id,
    label,
    see,
    covers,
    steps: [NOT_ADDED, { manifest }, { call: 'req-all' }],
  });
  /** A notice: the manifest changes under the added dApp, the page reloads, the notice is opened. */
  const notice = (id, label, manifest, see, covers) => ({
    id,
    label,
    see,
    covers,
    steps: [ADDED, { manifest }, REVIEW],
  });
  const perCall = (id, label, call, see, needs, covers = []) => ({
    id,
    label,
    see,
    needs,
    covers: ['prompt.per-call', `prompt.per-call-${needs}`, ...covers],
    steps: [ADDED, { call }],
  });
  /** A call on this tab while Freedom Agent holds it; the hold is lifted once it is answered. */
  // `before` is a call made first, while the tab is still the user's: the
  // file the Agent's prompt then acts on.
  const agent = (id, label, call, see, covers, needs, before) => ({
    id,
    label,
    see,
    covers,
    ...(needs ? { needs } : {}),
    steps: [ADDED, ...(before ? [{ call: before }] : []), HOLD, { call }, RELEASE],
  });

  const SECTIONS = [
    {
      id: 'pages',
      title: 'Freedom’s pages',
      intro: 'The only buttons that open a tab. Everything below stays on this page.',
      buttons: [
        page(
          'page-dapps',
          'freedom://dapps',
          'freedom://dapps',
          'The launcher: a tile per added dApp, search, Log and Files.'
        ),
        page(
          'page-details',
          'This dApp’s details',
          'details',
          'About, Permissions, Activity log, a tile per provider, Settings. “No such dApp” until it is added.'
        ),
        page(
          'page-log',
          'freedom://dapps/log',
          'freedom://dapps/log',
          'The whole session log in one window, earlier sessions a line each.'
        ),
        page(
          'page-files',
          'freedom://files',
          'freedom://files',
          'The explorer: one table of every file, Add and Export.'
        ),
        page('page-publish', 'freedom://publish', 'freedom://publish', 'Freedom’s publish page.'),
      ],
    },
    {
      id: 'sheets',
      title: 'Sheets',
      buttons: [
        {
          id: 'sheet-add',
          label: 'Add dApp',
          see: 'The first sheet: “Add dApp”, the version and signed tags under the name, eight rows under Requested permissions, each with a provider tag and a toggle that is on, (i) on the Files, Swarm publish and Radicle rows, the standing note, Decline and Add.',
          covers: [
            'prompt.consent',
            'prompt.consent-signed',
            'prompt.consent-disclosures',
            'prompt.consent-toggles',
            'prompt.consent-note',
          ],
          steps: [NOT_ADDED, { call: 'req-all' }],
        },
        {
          id: 'sheet-update',
          label: 'Permissions update',
          see: 'A later sheet: “Permissions update”, seven rows under Existing permissions and one, marked new, under Requested permissions.',
          covers: ['prompt.consent-change'],
          steps: [ADDED, { call: 'req-more' }],
        },
        edge(
          'sheet-unsigned',
          'Add dApp: unsigned',
          'unsigned',
          'The first sheet with the unsigned tag and the warning “This dApp was not signed by its author.”.',
          ['prompt.consent-unsigned']
        ),
        edge(
          'sheet-signed',
          'Add dApp: signed',
          'signed',
          'The first sheet with the signed tag and no warning.',
          ['prompt.consent-signed']
        ),
        edge(
          'sheet-needs-newer',
          'Add dApp: needs a newer Freedom',
          'needs-newer',
          'The first sheet with the “Requires Freedom …” marker; the banner behind it says Update Freedom.',
          ['prompt.consent-needs-newer']
        ),
        edge(
          'sheet-unknown-provider',
          'Add dApp: a provider this browser lacks',
          'unknown-provider',
          'The first sheet with a last row tagged Other (camera), its toggle locked off.',
          ['prompt.consent-ungrantable']
        ),
        {
          id: 'sheet-decline',
          label: 'Decline, then ask again',
          see: 'A sheet: press Decline. The status line says 4001 user_rejected, and the second request, made at once, is refused the same way with no sheet.',
          covers: ['prompt.consent-decline'],
          steps: [ADDED, { call: 'req-more' }, { call: 'req-more', as: 'asked again at once' }],
        },
        {
          id: 'sheet-twice',
          label: 'Two requests at once',
          see: 'One sheet; the second request is refused while it is open (4001 sheet_busy in the status line).',
          covers: ['prompt.consent-busy'],
          steps: [ADDED, { call: 'req-twice' }],
        },
        {
          id: 'sheet-background',
          label: 'Request in 5 s',
          see: 'Press, switch to another tab, wait, come back: no sheet over the other tab; this tab’s label is orange and the sheet shows when you are back.',
          covers: ['prompt.consent-background'],
          steps: [
            ADDED,
            { say: 'The request starts in 5 s: switch to another tab now, then come back.' },
            { wait: 5000 },
            { call: 'req-more' },
          ],
        },
        {
          id: 'sheet-remove',
          label: 'Remove dApp',
          see: 'The Remove dApp sheet in this pane: its Safe and private files (locked on), its shared file as a choice, Cancel and Remove. Remove leaves it not added.',
          covers: ['prompt.remove'],
          steps: [ADDED, { call: 'fill' }, { ctl: 'remove-sheet', tell: true }],
        },
      ],
    },
    {
      id: 'notices',
      title: 'Notices',
      intro:
        'Each swaps this dApp’s own manifest on the server, reloads this page in place and opens the notice that then waits (the press of the dApp label). Same address, same tab.',
      buttons: [
        notice(
          'notice-update',
          'Update',
          'v1.1',
          '“Update”: Version 1.0.0 → 1.1.0, Signing (same key), Decline and OK (no Build row: a dApp in development has no build reference). Switch tabs and back: it hides and returns with its tab.',
          ['notice.update', 'notice.signing', 'notice.tab']
        ),
        notice(
          'notice-update-more',
          'Update that asks for more',
          'v2',
          '“Update” with rows: files:read under Requested permissions, swarm:messaging under Relinquished permissions.',
          ['notice.update', 'notice.update-rows']
        ),
        notice(
          'notice-update-rotated',
          'Update with a rotated key',
          'rotated',
          '“Update” whose Signing row says the key was rotated by the previous key: an ordinary update, no warning.',
          ['notice.update', 'notice.signing']
        ),
        notice(
          'notice-missing',
          'Error reading: manifest missing',
          'missing',
          '“Update failed”: the new build has no manifest; Action “Update dApp (failed)”, Version “→ unknown”, calls fail until a valid build is back.',
          ['notice.missing']
        ),
        notice(
          'notice-invalid',
          'Error reading: manifest invalid',
          'invalid',
          '“Update failed”: the new build’s manifest is invalid, with what is wrong in it.',
          ['notice.invalid']
        ),
        notice(
          'notice-key-change',
          'Signing key changed',
          'new-key',
          '“Signing key changed”: Action “Update dApp”, Signing “New key, un-signed” with a red cross, Revoked permissions, Re-add… and Remove…',
          ['notice.key-change']
        ),
        notice(
          'notice-key-dropped',
          'Signing key changed: no longer signed',
          'unsigned',
          '“Signing key changed” for a build that dropped its signature.',
          ['notice.key-change']
        ),
      ],
    },
    {
      id: 'prompts',
      title: 'Prompts',
      buttons: [
        {
          id: 'prompt-storage',
          label: 'Storage',
          see: '“More storage”: Files tag, “Increase storage”, and the slider from 1 KB (current) to 8 GB; Reject and Allow.',
          covers: ['prompt.storage'],
          gesture: true,
          steps: [ADDED, { ctl: 'allowance', args: { bytes: 1024 } }, { call: 'file-big' }],
        },
        {
          id: 'prompt-unlock',
          label: 'Unlock',
          see: '“Unlock”: this dApp’s icon, “Unlock your identity”, the password, Cancel and Unlock. Cancel is 4100 locked.',
          covers: ['prompt.unlock'],
          steps: [ADDED, { ctl: 'lock' }, { call: 'safe-get' }],
        },
        {
          id: 'prompt-unlock-background',
          label: 'Unlock, from a background tab',
          see: 'Press, switch to another tab, wait, come back: the unlock prompt shows only once this tab is in front; unlocked from the pane meanwhile, the read completes by itself.',
          covers: ['prompt.unlock-background'],
          steps: [
            ADDED,
            { ctl: 'lock' },
            { say: 'The read starts in 5 s: switch to another tab now, then come back.' },
            { wait: 5000 },
            { call: 'safe-get' },
          ],
        },
        agent(
          'prompt-agent-file',
          'Agent: write a file',
          'file-shared',
          '“Write a file”: Provider, Action with “*with Freedom Agent in control” under it, File, Type, Size, Visibility, Auto-approve (off) and the content. Reject is 4100 agent_custody. Allow with Auto-approve on and the next write is not asked; “Everything back to the starting point” turns it off.',
          ['prompt.custody-write']
        ),
        agent(
          'prompt-agent-copy',
          'Agent: copy a file',
          'file-copy',
          '“Copy a file”: From, File, Size, Visibility and Auto-approve (off), its own setting: Allow with it on and the next copy is not asked.',
          ['prompt.custody-write'],
          null,
          'file-shared'
        ),
        agent(
          'prompt-agent-rename',
          'Agent: rename a file',
          'file-rename',
          '“Rename a file”, “wants to rename one of its files…”: From and To, no Auto-approve row.',
          ['prompt.custody-write'],
          null,
          'file-shared'
        ),
        agent(
          'prompt-agent-visibility',
          'Agent: change a file’s visibility',
          'file-visibility',
          '“Change visibility”: Action “Change a file’s visibility”, File and Visibility `shared` → `private`, no Auto-approve row; above the buttons, “A dApp can only change the visibility of its own files.”',
          ['prompt.custody-write'],
          null,
          'file-shared'
        ),
        agent(
          'prompt-agent-delete',
          'Agent: delete a file',
          'file-delete',
          '“Delete a file”: File, Size and Visibility, no Auto-approve row.',
          ['prompt.custody-write'],
          null,
          'file-shared'
        ),
        agent(
          'prompt-agent-safe-write',
          'Agent: write to the Safe',
          'safe-set',
          '“Safe write”: Provider, Action “Write a value” with “*with Freedom Agent in control” under it, and Size, never the key or the value.',
          ['prompt.custody-write']
        ),
        agent(
          'prompt-agent-safe-read',
          'Agent: read the Safe',
          'safe-get',
          '“Safe read”, “*with Freedom Agent in control” under its Action, and the amber box of two sentences; Reject is 4100 agent_custody.',
          ['prompt.custody-safe-read']
        ),
        agent(
          'prompt-agent-publish',
          'Agent: publish',
          'swarm-publish',
          'The publish prompt with “*with Freedom Agent in control” under its Action and no Auto-approve row.',
          ['prompt.per-call', 'prompt.per-call-swarm'],
          'swarm'
        ),
        perCall(
          'prompt-swarm-publish',
          'Swarm: publish data',
          'swarm-publish',
          '“wants to publish”: Provider (Swarm), Action “Publish a file”, type and size, Auto-approve (off), Reject and Allow.',
          'swarm',
          ['prompt.per-call-auto']
        ),
        perCall(
          'prompt-swarm-files',
          'Swarm: publish files',
          'swarm-files',
          'The publish prompt for a folder of two files.',
          'swarm'
        ),
        perCall(
          'prompt-swarm-feed-create',
          'Swarm: create a feed',
          'swarm-feed-create',
          'Action “Create a Feed”, the feed’s name.',
          'swarm'
        ),
        perCall(
          'prompt-swarm-feed-write',
          'Swarm: write to a feed',
          'swarm-feed-write',
          'Action “Write a Feed entry”. Allow “create a feed” once first, or the write has no feed to go to.',
          'swarm'
        ),
        perCall(
          'prompt-swarm-chunk',
          'Swarm: sign a chunk',
          'swarm-chunk',
          'Action “Sign a chunk”.',
          'swarm'
        ),
        perCall(
          'prompt-swarm-message',
          'Swarm: send a message',
          'swarm-message',
          'Action “Broadcast a message”, the topic.',
          'swarm'
        ),
        {
          id: 'prompt-swarm-connect',
          label: 'Swarm: connect',
          see: 'It gives its four Swarm rows up and connects again: a Permissions update sheet with Swarm’s rows under Requested permissions, never the wallet’s connect prompt.',
          covers: ['prompt.consent-change'],
          steps: [ADDED, { call: 'swarm-connect' }],
        },
        perCall(
          'prompt-radicle-seed',
          'Radicle: seed',
          'radicle-seed',
          'Provider (Radicle), Action, the test repository, Auto-approve (off).',
          'radicle'
        ),
        perCall(
          'prompt-radicle-unseed',
          'Radicle: stop seeding',
          'radicle-unseed',
          'The unseed prompt for the test repository. Allow “seed” once first.',
          'radicle'
        ),
        perCall(
          'prompt-radicle-issue',
          'Radicle: open an issue',
          'radicle-issue',
          'The issue’s title and whole description; its (i) says writes can’t be recalled.',
          'radicle'
        ),
        {
          id: 'prompt-radicle-connect',
          label: 'Radicle: connect',
          see: 'It gives its two Radicle rows up and connects again: a Permissions update sheet with Radicle’s rows under Requested permissions.',
          covers: ['prompt.consent-change'],
          steps: [ADDED, { call: 'radicle-connect' }],
        },
      ],
    },
    {
      id: 'states',
      title: 'Banner states',
      intro:
        'The thirteen states of the banner’s table, each on this tab. The dApp label in the address bar takes the same colour.',
      buttons: [
        {
          id: 'state-not-connected',
          state: 'not-connected',
          label: 'Not connected',
          see: 'Yellow: “Not connected”, “Add this dApp to connect it.”, with Add.',
          covers: ['banner.not-added', 'indicator.yellow'],
          steps: [NOT_ADDED],
        },
        {
          id: 'state-connected',
          state: 'connected',
          label: 'Connected',
          see: 'Purple: “Connected”, with Details, Pause and Files.',
          covers: ['banner.connected', 'indicator.connected'],
          steps: [ADDED],
        },
        {
          id: 'state-paused',
          state: 'paused',
          label: 'Paused',
          see: 'Yellow: “Paused”, “Click the play button to resume.”',
          covers: ['banner.paused', 'indicator.yellow'],
          steps: [ADDED, { ctl: 'pause', args: { paused: true } }],
        },
        {
          id: 'state-action-required',
          state: 'action-required',
          label: 'Action required',
          see: 'Orange: “Action required”, “Answer this dApp’s request.”, with Show. A sheet is raised and left with Back; Show or the dApp label brings it back.',
          covers: ['banner.waiting', 'prompt.consent-back', 'indicator.click', 'indicator.orange'],
          steps: [ADDED, { call: 'req-more', background: true }, { ctl: 'sheet-back' }],
        },
        {
          id: 'state-update-waiting',
          state: 'update-waiting',
          label: 'Update waiting',
          see: 'Orange: “Update waiting”, “Review changes to the dApp.”, with Review.',
          covers: ['banner.update', 'indicator.orange'],
          steps: [ADDED, { manifest: 'v1.1' }],
        },
        {
          id: 'state-update-freedom',
          state: 'update-freedom',
          label: 'Update Freedom',
          see: 'Red: “Update Freedom”, “Requires Freedom …”, no action.',
          covers: ['banner.needs-newer', 'indicator.red'],
          steps: [NOT_ADDED, { manifest: 'needs-newer' }],
        },
        {
          id: 'state-error-reading',
          state: 'error-reading',
          label: 'Error reading this dApp',
          see: 'Red: “Error reading this dApp”, no line under it and no action.',
          covers: ['banner.error-reading', 'indicator.red'],
          steps: [ADDED, { manifest: 'missing' }],
        },
        {
          id: 'state-key-change',
          state: 'key-change',
          label: 'Signing key changed',
          see: 'Red: “Signing key changed”, “Review the change to its signing key.”, with Review.',
          covers: ['banner.key-change', 'indicator.red'],
          steps: [ADDED, { manifest: 'new-key' }],
        },
        {
          id: 'state-agent',
          state: 'agent',
          label: 'Agent in control',
          see: 'Blue: “Agent in control”, no other line. “Release the Agent’s hold” below ends it.',
          covers: ['banner.agent', 'indicator.blue'],
          steps: [ADDED, HOLD],
        },
        {
          id: 'state-locked',
          state: 'locked',
          label: 'Locked',
          see: 'Freedom restarts and comes back on this page: orange label, and the pane is the unlock screen alone (a padlock, “Locked”, Unlock) until the first unlock.',
          covers: ['pane.sealed', 'indicator.orange'],
          steps: [
            ADDED,
            { restart: null },
            PANE,
            {
              say: 'Freedom is back on this page, sealed: the pane shows Locked until the first unlock.',
            },
          ],
        },
        {
          id: 'state-locked-later',
          label: 'Locked, after the first unlock',
          see: 'Nothing closes: the banner still says Connected and the pane stays open; a Safe call or a widening control asks for the unlock.',
          covers: ['pane.locked'],
          steps: [ADDED, { ctl: 'lock' }],
        },
        {
          id: 'state-identity-needed',
          state: 'identity-needed',
          label: 'Identity needed',
          see: 'Freedom restarts on this page with the identity set aside: orange label, and the pane is the create identity screen alone. Bring it back with the button below.',
          covers: ['pane.setup', 'indicator.orange'],
          steps: [
            { restart: 'aside' },
            PANE,
            {
              say: 'Freedom is back on this page without an identity: the pane shows Identity needed.',
            },
          ],
        },
        {
          id: 'state-identity-request',
          label: 'A request with no identity',
          see: 'While the identity is set aside: the pane opens on Identity needed and the request waits; closed, it fails 4100 no_identity.',
          covers: ['prompt.create-identity'],
          steps: [{ call: 'req-all' }],
        },
        {
          id: 'state-identity-back',
          label: 'Bring the identity back',
          see: 'Freedom restarts on this page with the first identity again, sealed (Locked until you unlock).',
          covers: [],
          steps: [
            { restart: 'back' },
            PANE,
            {
              say: 'Freedom is back on this page with the first identity, sealed until you unlock.',
            },
          ],
        },
        {
          id: 'state-not-a-dapp',
          state: 'not-a-dapp',
          label: 'Not a dApp',
          see: 'Grey: “Not a dApp”, the state row alone; this address serves no manifest and is not added.',
          covers: ['banner.not-dapp', 'indicator.grey'],
          steps: [NOT_ADDED, { manifest: 'missing' }],
        },
        {
          id: 'state-provider-unavailable',
          state: 'provider-unavailable',
          label: 'Provider unavailable',
          see: 'Red: “Provider unavailable”, “Radicle isn’t running.” A stand-in: the launcher tells this Freedom that Radicle is disabled for the profile, which nothing in its settings does while leaving the sidebar.',
          covers: ['indicator.red'],
          steps: [ADDED, { ctl: 'provider-down', args: { on: true } }],
        },
      ],
    },
    {
      id: 'reset',
      title: 'Reset',
      buttons: [
        {
          id: 'reset-all',
          label: 'Reset everything',
          see: 'This dApp’s own manifest, its allowance at 1 GB, no hold of the Agent’s, call budgets empty, not paused, Auto-approve off, the provider stand-in off, no notice waiting. Added stays added, with everything; not added stays so.',
          covers: [],
          steps: [{ ready: 'keep' }, { manifest: 'base' }],
        },
        {
          id: 'reset-manifest',
          label: 'Its own manifest',
          see: 'Serves the manifest file again and reloads; an update or an error notice that waited goes.',
          covers: [],
          steps: [{ manifest: 'base' }],
        },
        {
          id: 'reset-allowance',
          label: 'Allowance to 1 GB',
          see: 'The default allowance again.',
          covers: [],
          steps: [{ ctl: 'allowance', args: { bytes: GiB } }],
        },
        {
          id: 'reset-hold',
          label: 'Release the Agent’s hold',
          see: 'The banner leaves “Agent in control”.',
          covers: [],
          steps: [RELEASE],
        },
        {
          id: 'reset-budgets',
          label: 'Call budgets',
          see: 'Empties the per-minute call budgets, after a 4290.',
          covers: [],
          steps: [{ ctl: 'budgets' }],
        },
        {
          id: 'reset-resume',
          label: 'Resume',
          see: 'Ends Paused (asks for the unlock while locked).',
          covers: [],
          steps: [{ ctl: 'pause', args: { paused: false } }],
        },
        {
          id: 'reset-provider',
          label: 'Provider stand-in off',
          see: 'Ends Provider unavailable.',
          covers: [],
          steps: [{ ctl: 'provider-down', args: { on: false } }],
        },
        {
          id: 'reset-forget',
          label: 'Forget this dApp',
          see: 'Removes its record, its Safe and its files without the sheet: Not connected.',
          covers: [],
          steps: [NOT_ADDED],
        },
        {
          id: 'reset-add',
          label: 'Add it without the sheet',
          see: 'A record of its own manifest with every permission, by what Add on the sheet runs: Connected.',
          covers: [],
          steps: [ADDED],
        },
      ],
    },
  ];

  /**
   * The pane cases of the inventory that have no button here, and why. `id`
   * is the UI_INVENTORY key of guide/steps.js.
   */
  const NO_BUTTON = [
    {
      id: 'indicator.hidden',
      what: 'No dApp label at all',
      why: 'Only on a site that is not on a dApp scheme; this page is always a development dApp address.',
    },
    {
      id: 'indicator.narrow',
      what: 'The label as just “d”',
      why: 'A matter of the window’s width, not of this dApp: narrow the window by hand.',
    },
    {
      id: 'prompt.consent-raw-key',
      what: 'A raw key on the sheet, cut short with a copy button',
      why: 'The key of a dApp on a raw bzz:// or ipfs:// address; this one’s key is dev:surfaces.',
    },
    {
      id: 'notice.references',
      what: 'The Build row’s previous reference',
      why: 'Only a build on Swarm or IPFS has a reference; one served from localhost has none.',
    },
    {
      id: 'pane.summary',
      what: 'The Summary’s three figures',
      why: 'Always in the pane beside this page once it is unlocked; nothing raises it.',
    },
    {
      id: 'pane.sections',
      what: 'The five collapsible headers',
      why: 'Always in the pane beside this page once it is unlocked; nothing raises them.',
    },
    {
      id: 'pane.log',
      what: 'The Session log section',
      why: 'Always in the pane; every button here adds its lines to it.',
    },
    {
      id: 'pane.list',
      what: 'The dApps list',
      why: 'Always in the pane; this dApp’s row takes the dot of the state a button puts it in.',
    },
    {
      id: 'pane.cap',
      what: 'Total dApp storage',
      why: 'A setting of the pane, the same whatever the tab shows.',
    },
    {
      id: 'pane.notes',
      what: 'The (i) notes and Dismissed messages',
      why: 'Controls of the pane itself, the same whatever the tab shows.',
    },
    {
      id: 'pane.agent-switches',
      what: 'The Freedom Agent switches',
      why: 'Settings of the pane, the same whatever the tab shows.',
    },
    {
      id: 'pane.developer',
      what: 'Developer settings and Wipe dev data',
      why: 'Settings of the pane; switching the development realm off would take this page’s window.dapp away.',
    },
  ];

  /** The families of UI_INVENTORY that are drawn in the pane or on the label, which this page is for. */
  const PANE_FAMILIES = ['indicator', 'banner', 'pane', 'prompt', 'notice'];

  const buttons = () => SECTIONS.flatMap((s) => s.buttons);

  return { LABEL, ALL, SECTIONS, CALLS, NO_BUTTON, PANE_FAMILIES, buttons };
});
