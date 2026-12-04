// SUPERSEDED: no page loads this any more. The Surfaces dApp (test-dapps/surfaces/)
// shows every surface on itself, on one page; surfaces.html points there.
// Kept as it was, for reference.
//
// All surfaces: every screen, prompt and state of the dApps UI as one line
// each, with the fewest presses that show it. The guide (steps.js) is the
// test; this page is for looking. Read by surfaces.html as a script, and by
// _tools/guide/surfaces.test.js as a module, which fails when a UI_INVENTORY
// key of steps.js has neither a line here nor an entry in NOT_REACHABLE.
//
// A line is { id, title, steps, see, covers } with, where they apply,
//   state        the row of the banner's table it shows (dapp-state.js)
//   needs        the local network it cannot do without
//   guide        the step of steps.js that has it in full
//   unreachable  why nothing here can bring it about (then it has no steps)
// A step is one control, or a list of controls drawn together:
//   { label, dapp, run?, mark?, held? }   a fixture, in the one tab all of
//       them share; `run` and `mark` name buttons it presses or outlines by
//       itself once loaded (_common/lab.js); `held` leaves on the tab the
//       hold an Agent line's step before took, which any other link lifts
//   { label, url } { label, details } { label, swarm } { label, ipfs }
//   { label, rad: true }                  as the links of steps.js
//   { label, action, args?, unless? }     a call of the control endpoint; an
//       error containing `unless` means there was nothing to do
//   { label, actions: [...] }             several of them, in order
//   { say }                               what the person does, in a few words

(function (root, factory) {
  const value = factory();
  if (typeof module === 'object' && module.exports) module.exports = value;
  else {
    root.guideSurfaces = value;
    value.mount(root.document, root);
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const NAMES = {
    prompts: 'Prompt lab',
    changing: 'Changing dapp',
    signed: 'Signed check',
    core: 'Core check',
    safe: 'Safe check',
    reader: 'Shared reader',
    wallet: 'Wallet dapp',
    nomanifest: 'No manifest',
    legacy: 'Old manifest',
  };
  const GiB = 1024 * 1024 * 1024;

  const open = (dapp) => ({ label: `Open ${NAMES[dapp]}`, dapp });
  /** Opens a fixture and presses its button(s) `run`. */
  const press = (dapp, run, what) => ({ label: `${NAMES[dapp]}: ${what}`, dapp, run });
  const page = (url, label) => ({ label: label || url, url });
  const details = (dapp) => ({ label: `Details of ${NAMES[dapp]}`, details: dapp });
  const act = (label, action, args) => ({ label, action, ...(args ? { args } : {}) });
  const serve = (label, fixture, name) => act(label, 'variant', { label: fixture, name });
  const say = (text) => ({ say: text });

  const LOCK = act('Lock the identity', 'lock');
  const RELEASE = {
    ...act('Release the Agent’s hold', 'custody', { label: 'prompts', held: false }),
    unless: 'in a tab first',
  };
  // Every fixture link leads into one tab, so the hold taken in step 2 is on
  // the tab step 3 runs the call in. Step 2 holds every open Prompt lab tab.
  const HOLD = [
    { label: 'Open Prompt lab', dapp: 'prompts', held: true },
    act('Agent takes that tab', 'custody', { label: 'prompts', held: true }),
  ];
  const inHeld = (run, what) => ({
    label: `In that tab: ${what}`,
    dapp: 'prompts',
    held: true,
    run,
  });
  const ADD_CHANGING = [
    press('changing', 'req,store', 'Request, then store a file and a value'),
    say('then **Add** on the sheet (skip this step once it is added)'),
  ];
  const ADD_SIGNED = [
    press('signed', 'req,store', 'Request, then store a value and two files'),
    say('then **Add** on the sheet (skip this step once it is added)'),
  ];
  // A first sheet is for a dApp that is not added; removing it is the way back.
  const REMOVE_CHANGING = [
    details('changing'),
    say('if it is added, **Remove** it under Settings (“No such dApp” when it is not)'),
  ];
  const REVIEW = say('press **Review** in the banner');

  const SECTIONS = [
    {
      id: 'start',
      title: 'Start here',
      intro:
        'Keep the sidebar open on its **dApps** tab: the pane, the sheets, the notices and the prompts are drawn there. Most lines count on the Prompt lab being added with every permission, so do these two once.',
      lines: [
        {
          id: 'add-lab',
          title: 'Add the Prompt lab',
          steps: [
            press('prompts', 'req-all', 'Request everything'),
            say('press **Add**, every row left on'),
          ],
          see: 'The lab’s log says what it holds: all nine permissions. With them held already, nothing is asked.',
          covers: [],
          guide: 'sheet-add',
        },
        {
          id: 'fill-lab',
          title: 'Give the pages something to show',
          steps: [
            press(
              'prompts',
              'safe-set,safe-bytes,file-text,file-private,file-picture,file-publication',
              'two Safe values, three files, a publication'
            ),
          ],
          see: 'The lab’s log has a line per call, each with its result: its Safe then holds two keys, and it has a shared text, a private one and a picture with a recorded publication.',
          covers: [],
        },
      ],
    },
    {
      id: 'pages',
      title: 'Pages',
      lines: [
        {
          id: 'launcher',
          title: 'Launcher',
          steps: [page('freedom://dapps')],
          see: 'One tile per dApp: a large icon with its state dot, then its name, key and version, a yellow **DEV** tag on test dApps; a search field, **Log** and **Files**.',
          covers: ['launcher.tiles', 'launcher.search', 'launcher.dots'],
          guide: 'launcher',
        },
        {
          id: 'details',
          title: 'A dApp’s details page',
          steps: [details('prompts')],
          see: '“← All dApps”, then two columns: left, **About** (state dot, name, key with a copy button, tags, **Pause** and **Launch**, the links); right, **Permissions** with a switch per row, **Activity log** and **Settings** (Allow Freedom Agent control, Export, Remove).',
          covers: [
            'details.title',
            'details.dapp',
            'details.links',
            'details.rows',
            'details.activity',
            'details.settings',
          ],
          guide: 'details-dapp',
        },
        {
          id: 'details-tiles',
          title: 'Its provider tiles',
          steps: [details('prompts')],
          see: 'After About, a tile per provider it holds something under: **Safe** (bytes, keys, a line per key ending `[copy | delete]`), **Files** (used of its allowance, with the arrows), **Swarm** and **Radicle**; none for `camera`, the provider this browser lacks.',
          covers: [
            'details.safe',
            'details.files',
            'details.swarm',
            'details.radicle',
            'details.unknown-provider',
          ],
          guide: 'safe-section',
        },
        {
          id: 'details-pause',
          title: 'Pause, on the details page',
          steps: [details('prompts'), say('press **Pause** in the About tile, then **Resume**')],
          see: 'The button reads **Resume**; the dot on the icon is yellow and says “Paused” on hover.',
          covers: ['details.pause'],
          guide: 'details-pause',
        },
        {
          id: 'details-greyed',
          title: 'A tile greyed',
          steps: [
            details('prompts'),
            say('switch “Store private data for this dApp” off, look, switch it on again'),
          ],
          see: 'With its one permission off the **Safe** tile stays (it holds data) and is greyed: its tag, its figure and its lines are muted.',
          covers: ['details.greyed'],
          guide: 'details-greyed',
        },
        {
          id: 'details-wallet',
          title: 'The Wallet tile, and the wallet’s prompts',
          steps: [
            press('wallet', 'req,connect', 'Request files, then Connect a wallet'),
            say('**Add** on the sheet, then approve the connection on the Wallet tab'),
            details('wallet'),
          ],
          see: 'The wallet’s prompts are unchanged and stay on the Wallet tab; the details page has a **Wallet** tile, last in the left column: the account in a pill with a copy button, and a red **Disconnect**.',
          covers: ['shipped.wallet', 'details.wallet'],
          guide: 'wallet-connect',
        },
        {
          id: 'details-not-found',
          title: 'A dApp that is not there',
          steps: [page('freedom://dapps/nothing.eth')],
          see: '“No such dApp”, and the way back to all dApps.',
          covers: ['details.not-found'],
          guide: 'details-not-found',
        },
        {
          id: 'log',
          title: 'Activity log',
          steps: [page('freedom://dapps/log')],
          see: '“← All dApps”, **Activity Log**, “Kept 90 days”, a search with **Type** and **Who**, **Export** and **Clear all**, and one terminal box: every earlier session a line that opens in place, the latest open at its bottom.',
          covers: ['log.page', 'log.sessions', 'log.filters', 'log.export'],
          guide: 'log-page',
        },
        {
          id: 'files',
          title: 'Files',
          steps: [page('freedom://files')],
          see: 'One table: an icon, Name (its facts on hover), Author, Location, Added, Size and a “⋯”, a **DEV** tag after a test dApp’s file; **Search files…**, **Filter**, **Add** and **Export**; the pool’s usage under the title.',
          covers: [
            'explorer.list',
            'explorer.icons',
            'explorer.author',
            'explorer.inspector',
            'explorer.toolbar',
            'explorer.location',
            'explorer.storage',
            'explorer.dev',
            'explorer.export',
            'explorer.add',
          ],
          guide: 'files-list',
        },
        {
          id: 'files-menu',
          title: 'A file’s menu',
          steps: [page('freedom://files'), say('press a row’s “⋯”; **Delete** asks first')],
          see: 'Four lines: **Mark `private`** or **Mark `shared`**, **Publish to Swarm**, **Copy** and, after a rule, **Delete** in red, whose confirm names the file.',
          covers: ['explorer.mark', 'explorer.copy', 'explorer.delete'],
          guide: 'files-mark',
        },
        {
          id: 'files-publish',
          title: 'Publish a file from its row',
          needs: 'swarm',
          steps: [page('freedom://files'), say('“⋯”, then **Publish to Swarm**')],
          see: '`freedom://publish` opens in a new tab with the file already chosen: its name and size where the text box would be, and **Publish** and **Cancel**.',
          covers: ['explorer.publish'],
          guide: 'files-publish',
        },
        {
          id: 'files-folders',
          title: 'A seeded repository, as a folder',
          needs: 'radicle',
          steps: [
            press('prompts', 'radicle-seed', 'Seed the test repository'),
            say('press **Allow**'),
            page('freedom://files'),
          ],
          see: 'The repository is a row of the one table, with a folder icon, the Radicle icon under Location and a **DEV** tag after its name; its menu is **Open**, **Copy** and **Delete**.',
          covers: ['explorer.folders'],
          guide: 'radicle-folders',
        },
        {
          id: 'publish',
          title: 'Publish',
          steps: [page('freedom://publish')],
          see: 'The three action cards and Recent Publishes; a file sent here from the explorer shows its name and size with **Publish** and **Cancel**.',
          covers: [],
        },
      ],
    },
    {
      id: 'locked',
      title: 'The same, locked and with no identity',
      intro:
        'Locking keeps everything open; the unlock screens come only before the first unlock of a session, so they take a restart. Freedom then opens on the guide: come back through **All surfaces** at its top.',
      lines: [
        {
          id: 'locked',
          title: 'Locked after an unlock',
          steps: [LOCK, [open('prompts'), details('prompts')]],
          see: 'Nothing closes in the pane: the banner still says “Connected” and the Summary has no lock line. On the details page the Safe tile has **Unlock** in place of Export and its box says “Unlock to view your Safe.”',
          covers: ['pane.locked', 'details.safe-locked'],
          guide: 'locked-details',
        },
        {
          id: 'sealed',
          title: 'Sealed: before the first unlock',
          steps: [
            act('Restart Freedom', 'restart'),
            say('come back here'),
            [
              open('prompts'),
              details('prompts'),
              page('freedom://files'),
              page('freedom://dapps'),
              page('freedom://dapps/log'),
            ],
          ],
          see: 'The pane shows the unlock screen and nothing else: a padlock, **Locked**, “Unlock your identity to use dApps” and **Unlock**; Files and the details page show the same screen, centred, with no page title and no figures.',
          covers: ['pane.sealed', 'explorer.sealed'],
          guide: 'sealed',
        },
        {
          id: 'no-identity',
          title: 'No identity',
          steps: [
            act('Set the identity aside and restart', 'new-identity'),
            say('come back here'),
            [
              open('prompts'),
              page('freedom://dapps'),
              page('freedom://dapps/log'),
              page('freedom://files'),
            ],
          ],
          see: 'The pane and each page are one screen: a key, **Identity needed**, “Create an identity to use dApps” and **Create identity**. An empty profile shows the same: `npm run guide:dapps -- --fresh`. **Bring the first identity back**, under Reset, undoes the button.',
          covers: ['pane.setup', 'pages.setup'],
          guide: 'pages-empty',
        },
        {
          id: 'no-identity-request',
          title: 'A request with no identity',
          steps: [[say('With no identity:'), press('prompts', 'req-files', 'Request files')]],
          see: 'The dApps pane opens on the **Identity needed** screen and the request waits; the identity setup does not open by itself.',
          covers: ['prompt.create-identity'],
          guide: 'request-no-identity',
        },
        {
          id: 'previous-identity',
          title: 'Data of a previous identity',
          steps: [
            say('with the identity set aside, create a new one'),
            [details('prompts'), page('freedom://files')],
          ],
          see: '“From a previous identity” in the Safe tile and, in an amber line above the table, in the explorer: size and **Delete** only.',
          covers: ['details.previous-identity', 'explorer.previous-identity'],
          guide: 'new-identity',
        },
      ],
    },
    {
      id: 'pane',
      title: 'The pane, and the banner’s 13 states',
      intro:
        'A tab is in exactly one state, the first row of the table that is true of it; the **dApp** label in the address bar takes the same colour. The states are in the table’s order.',
      lines: [
        {
          id: 'pane-rest',
          title: 'The pane at rest',
          steps: [open('prompts'), say('open the sidebar on its **dApps** tab')],
          see: 'The banner, then five sections, each with a header that folds it: **Summary** (three figures), **dApps** (every added dApp, a state dot over its icon, **DEV** tags), **Session log** (a terminal: time, who acted, then Label: action), **Settings** and **Developer settings**.',
          covers: ['pane.summary', 'pane.sections', 'pane.list', 'pane.log'],
          guide: 'pane-sections',
        },
        {
          id: 'pane-settings',
          title: 'Its Settings and Developer settings',
          steps: [open('prompts'), say('unfold **Settings** and **Developer settings**')],
          see: '**Total dApp storage** (4, 8, 16 or 32 GB), the two Freedom Agent switches, an (i) note per row, **Dismissed messages** with **Restore**; under the **DEV** header, **Development realm** and **Wipe dev data**.',
          covers: ['pane.cap', 'pane.notes', 'pane.agent-switches', 'pane.developer'],
          guide: 'pane-notes',
        },
        {
          id: 'state-identity-needed',
          title: '1 · Identity needed',
          state: 'identity-needed',
          steps: [[say('With no identity (the section above):'), open('prompts')]],
          see: 'An orange **dApp** label whose tooltip says “Identity needed”; it opens the pane on the create identity screen, with no banner.',
          covers: ['pane.setup', 'indicator.orange'],
          guide: 'banner-create',
        },
        {
          id: 'state-locked',
          title: '2 · Locked',
          state: 'locked',
          steps: [[say('While sealed (the section above):'), open('prompts')]],
          see: 'The **dApp** label is orange (“Locked”), and the pane shows the unlock screen and nothing else: no banner, no list, no settings.',
          covers: ['pane.sealed', 'indicator.orange'],
          guide: 'sealed',
        },
        {
          id: 'state-key-change',
          title: '3 · Signing key changed',
          state: 'key-change',
          steps: [
            ADD_SIGNED,
            serve('Serve it signed by another key', 'signed', 'new-key'),
            open('signed'),
          ],
          see: 'The banner and the label are red: “Signing key changed”, “Review the change to its signing key.”, with **Review**.',
          covers: ['banner.key-change', 'indicator.red'],
          guide: 'key-change',
        },
        {
          id: 'state-error-reading',
          title: '4 · Error reading this dApp',
          state: 'error-reading',
          steps: [
            ADD_CHANGING,
            serve('Serve no manifest', 'changing', 'missing'),
            open('changing'),
          ],
          see: 'The banner and the label are red: “Error reading this dApp”, with no other line and no arrow button; its three icon buttons still work.',
          covers: ['banner.error-reading', 'indicator.red'],
          guide: 'update-missing',
        },
        {
          id: 'state-update-freedom',
          title: '5 · Update Freedom',
          state: 'update-freedom',
          steps: [
            serve('Serve the manifest for a newer host', 'changing', 'needs-newer'),
            open('changing'),
          ],
          see: 'The banner and the label are red: “Update Freedom”, “Requires Freedom BrowserSpec v9.”, with no arrow button. An added Changing dapp says “Update waiting” first: **Review**, then **OK**.',
          covers: ['banner.needs-newer', 'indicator.red'],
          guide: 'sheet-needs-newer',
        },
        {
          id: 'state-provider-unavailable',
          title: '6 · Provider unavailable',
          state: 'provider-unavailable',
          unreachable:
            'The one way to make a provider unavailable here, turning the identity wallet off, takes the sidebar away with it: the label’s red is all that shows.',
          covers: [],
        },
        {
          id: 'state-action-required',
          title: '7 · Action required',
          state: 'action-required',
          steps: [
            press('prompts', 'req-more', 'Request one more'),
            say('press the arrow at the top of the sheet'),
          ],
          see: 'The banner is orange and says “Action required”, “Answer this dApp’s request.”; the label is orange too. The banner’s arrow (**Show**) and a click on the label both bring the same sheet back.',
          covers: ['banner.waiting', 'prompt.consent-back', 'indicator.click', 'indicator.orange'],
          guide: 'sheet-back',
        },
        {
          id: 'state-update-waiting',
          title: '8 · Update waiting',
          state: 'update-waiting',
          steps: [ADD_CHANGING, serve('Serve version 1.1.0', 'changing', 'v1.1'), open('changing')],
          see: 'The banner is orange: “Update waiting”, “Review changes to the dApp.”, with **Review**; calls fail with `4100 update_pending`. Nothing waits when 1.1.0 was accepted before: serve 2.0.0 (below) or its own manifest (Reset).',
          covers: ['banner.update', 'indicator.orange'],
          guide: 'update-plain',
        },
        {
          id: 'state-agent',
          title: '9 · Agent in control',
          state: 'agent',
          steps: [...HOLD, { label: 'Open it again', dapp: 'prompts', held: true }],
          see: 'On the tab the Agent holds, the **dApp** label and the banner are blue: “Agent in control”, with no other line.',
          covers: ['banner.agent', 'indicator.blue', 'agent.held-tab'],
          guide: 'agent-safe',
        },
        {
          id: 'state-paused',
          title: '10 · Paused',
          state: 'paused',
          steps: [
            open('prompts'),
            say('press the pause icon in the banner; the play icon resumes'),
          ],
          see: 'The **dApp** label and the banner are yellow, the banner says “Paused”, “Click the play button to resume.”, and a write fails with `4100 disabled`.',
          covers: ['banner.paused', 'indicator.yellow'],
          guide: 'pane-pause',
        },
        {
          id: 'state-not-connected',
          title: '11 · Not connected',
          state: 'not-connected',
          steps: [[say('One that is not added:'), open('core'), open('safe'), open('reader')]],
          see: 'The banner is yellow and says “Not connected”, “Add this dApp to connect it.”, with an arrow button named **Add**, which opens the sheet with everything its manifest declares; its three icon buttons are greyed.',
          covers: ['banner.not-added', 'indicator.yellow'],
          guide: 'sheet-banner-add',
        },
        {
          id: 'state-connected',
          title: '12 · Connected',
          state: 'connected',
          steps: [open('prompts')],
          see: 'The **dApp** label is purple; the banner is purple and says “Connected”, with no other line; its three icon buttons (Details, Pause, Files) are lit.',
          covers: ['banner.connected', 'indicator.connected'],
          guide: 'pane-connected',
        },
        {
          id: 'state-not-a-dapp',
          title: '13 · Not a dApp',
          state: 'not-a-dapp',
          steps: [[open('nomanifest'), open('legacy'), page('freedom://settings')]],
          see: 'On all three the banner is grey and is one row: “Not a dApp”. The two test sites have the **dApp** label, grey; freedom://settings has no label.',
          covers: ['banner.not-dapp', 'indicator.grey', 'indicator.hidden'],
          guide: 'pane-not-dapps',
        },
      ],
    },
    {
      id: 'sheets',
      title: 'Sheets and notices',
      intro:
        'A sheet is asked for by the dApp’s own call, so each line opens the fixture on that call. A notice waits for **Review**, or for a click on the **dApp** label.',
      lines: [
        {
          id: 'sheet-first',
          title: 'Add dApp: the first sheet',
          steps: [
            [
              say('One that is not added:'),
              press('prompts', 'req-all', 'Request everything'),
              press('reader', 'req', 'Request'),
              press('wallet', 'req', 'Request files'),
            ],
          ],
          see: 'Titled “Add dApp”: the icon, the name with a yellow **DEV** tag, the key with a copy button and the version; “Requested permissions”, each row tagged with its provider, its toggle on, its reason beneath, an (i) where it has more to say; the blue note; **Decline** and **Add**. An added dApp gets the next line’s sheet, or none: **Remove** under Settings on its details page makes it new again.',
          covers: [
            'prompt.consent',
            'prompt.consent-disclosures',
            'prompt.consent-toggles',
            'prompt.consent-note',
          ],
          guide: 'sheet-first',
        },
        {
          id: 'sheet-change',
          title: 'Permissions update: a later sheet',
          steps: [press('prompts', 'req-more', 'Request one more')],
          see: 'Titled “Permissions update”, “is requesting additional permissions” under the name. “Existing permissions”: the rows held, on, without their reason. “Requested permissions”, with a green **new** tag: the row the lab gave up to ask for it again.',
          covers: ['prompt.consent-change'],
          guide: 'sheet-change',
        },
        {
          id: 'sheet-unsigned',
          title: 'Sheet edge: unsigned',
          steps: [press('prompts', 'req-more', 'Request one more')],
          see: 'A red **unsigned** tag in the header, and one amber box after the list: “This dApp is not signed by its author.”.',
          covers: ['prompt.consent-unsigned'],
          guide: 'sheet-first',
        },
        {
          id: 'sheet-signed',
          title: 'Sheet edge: signed',
          steps: [press('signed', 'req-more', 'Request one more')],
          see: 'A green **signed** tag in the header, and no warning box.',
          covers: ['prompt.consent-signed'],
          guide: 'sheet-signed',
        },
        {
          id: 'sheet-needs-newer',
          title: 'Sheet edge: needs a newer Freedom',
          steps: [
            REMOVE_CHANGING,
            serve('Serve the manifest for a newer host', 'changing', 'needs-newer'),
            press('changing', 'req', 'Request'),
          ],
          see: '“Requires Freedom BrowserSpec v9.” in the sheet’s warning box, under “This dApp is not signed by its author.”; nothing is blocked. Left added, Changing dapp shows an update notice instead, which carries the marker too.',
          covers: ['prompt.consent-needs-newer'],
          guide: 'sheet-needs-newer',
        },
        {
          id: 'sheet-other',
          title: 'Sheet edge: a provider this browser lacks',
          steps: [
            REMOVE_CHANGING,
            serve('Serve the manifest with a camera', 'changing', 'unknown-provider'),
            press('changing', 'req', 'Request'),
          ],
          see: 'The last row is tagged **OTHER** in grey, under a warning sign, and reads `camera:capture`; only its toggle is greyed, off and locked. Only a first sheet has it; the Prompt lab’s first sheet ends with the same row.',
          covers: ['prompt.consent-ungrantable'],
          guide: 'sheet-ungrantable',
        },
        {
          id: 'sheet-raw-key',
          title: 'Sheet edge: a raw key',
          steps: [
            [
              { label: 'Prompt lab on Swarm', swarm: 'prompts' },
              { label: 'IPFS check by CID', ipfs: 'base' },
              { label: 'IPFS check by name', ipfs: 'name' },
            ],
            say('press **Request everything** there, or **Request files:own**'),
          ],
          see: 'The key is cut short in the middle, with no **DEV** tag; **Copy** copies the whole key and says “Copied” for a moment.',
          covers: ['prompt.consent-raw-key'],
          guide: 'sheet-raw-swarm',
        },
        {
          id: 'sheet-decline',
          title: 'Decline, and what follows',
          steps: [
            press('prompts', 'req-more', 'Request one more'),
            say('press **Decline**, then **Request files** in that tab, four times'),
          ],
          see: 'The request fails with `4001 user_rejected`; every further request fails at once with no sheet, and from the third on it says `cooldown`.',
          covers: ['prompt.consent-decline'],
          guide: 'sheet-decline',
        },
        {
          id: 'sheet-background',
          title: 'A request from a background tab',
          steps: [
            press('prompts', 'req-later', 'Request in 5 s'),
            say('switch to another tab at once, wait, switch back'),
          ],
          see: 'Nothing appears over the other tab; the sheet appears when you come back, hides when you leave and returns again.',
          covers: ['prompt.consent-background'],
          guide: 'sheet-background',
        },
        {
          id: 'sheet-busy',
          title: 'Two requests at once',
          steps: [press('prompts', 'req-twice', 'Request twice at once')],
          see: 'One sheet. The second request fails with `4001 sheet_busy`, as the lab’s log says.',
          covers: ['prompt.consent-busy'],
          guide: 'sheet-busy',
        },
        {
          id: 'reconnect',
          title: 'Connecting again through a provider’s own call',
          steps: [
            details('prompts'),
            say('switch the four Swarm rows off'),
            press('prompts', 'swarm-connect', 'Swarm, Connect'),
          ],
          see: 'The dApps sheet with the Swarm rows, never the wallet’s connect prompt.',
          covers: ['prompt.consent-change'],
          guide: 'swarm-reconnect',
        },
        {
          id: 'notice-update',
          title: 'Update notice',
          steps: [
            ADD_CHANGING,
            serve('Serve version 1.1.0', 'changing', 'v1.1'),
            open('changing'),
            REVIEW,
          ],
          see: 'Titled “Update”, “was updated” under the name: a table with Version (old → new), Signing (“Not signed”) and Build, then the warning “This dApp is not signed by its author.”, the blue note, **Decline** and **OK**. It hides with its tab and comes back with it.',
          covers: ['notice.update', 'notice.signing', 'notice.references', 'notice.tab'],
          guide: 'update-plain',
        },
        {
          id: 'notice-update-rows',
          title: 'An update that asks for more',
          steps: [
            ADD_CHANGING,
            serve('Serve version 2.0.0', 'changing', 'v2'),
            open('changing'),
            REVIEW,
          ],
          see: '“From the author”: this build’s release note, the author’s own words on two lines, and its address in full. “Requested permissions”: what the new build asks for, tagged, on, with its reason. “Relinquished permissions”: what it gave up, struck through, with no toggle.',
          covers: ['notice.update-rows'],
          guide: 'update-more',
        },
        {
          id: 'update-pages',
          title: 'An update waiting, on the pages',
          steps: [
            [
              say('While a notice of Changing dapp waits:'),
              page('freedom://dapps'),
              details('changing'),
            ],
          ],
          see: 'The tile says “update pending”; the details page names both versions.',
          covers: ['details.pending', 'launcher.dots'],
          guide: 'update-plain',
        },
        {
          id: 'notice-same-key',
          title: 'An update signed by the same key',
          steps: [ADD_SIGNED, serve('Same key, 1.1.0', 'signed', 'update'), open('signed'), REVIEW],
          see: 'Signing reads “Same key” with a green check, the header tag is **signed**, and there is no warning box.',
          covers: ['notice.signing'],
          guide: 'update-signed',
        },
        {
          id: 'notice-rotated',
          title: 'An update signed by a rotated key',
          steps: [
            ADD_SIGNED,
            serve('New key, endorsed by the old', 'signed', 'rotated'),
            open('signed'),
            REVIEW,
          ],
          see: 'An ordinary notice whose Signing row reads “New key, endorsed by the previous”; the tag says “signed · key rotated”.',
          covers: ['notice.signing'],
          guide: 'update-rotated',
        },
        {
          id: 'notice-missing',
          title: 'Error reading this dApp: no manifest',
          steps: [
            ADD_CHANGING,
            serve('Serve no manifest', 'changing', 'missing'),
            open('changing'),
            say('click the red **dApp** label'),
          ],
          see: 'Titled “Error reading this dApp”, “can’t be read” under the name: a red box “Its new build has no manifest. Nothing runs until a valid build arrives.”, then Permissions “kept, unused” and Auto-approve “turned off”; **Settings ↗** and **Dismiss**.',
          covers: ['notice.missing'],
          guide: 'update-missing',
        },
        {
          id: 'notice-invalid',
          title: 'Error reading this dApp: an invalid manifest',
          steps: [
            ADD_CHANGING,
            serve('Serve an invalid manifest', 'changing', 'invalid'),
            open('changing'),
            say('click the red **dApp** label'),
          ],
          see: 'The same notice, saying “an invalid manifest”, with the reasons under “Validation errors”.',
          covers: ['notice.invalid'],
          guide: 'update-invalid',
        },
        {
          id: 'notice-key-change',
          title: 'Signing key changed',
          steps: [
            ADD_SIGNED,
            serve('Serve it signed by another key', 'signed', 'new-key'),
            open('signed'),
            REVIEW,
          ],
          see: '“Signing key changed”, “is signed by a new key” under the name; a red box: “This dApp’s latest build is signed by a different key. This new build will have no access to the previous build’s data.”; “From the new signer”, the new build’s release note, then “Freedom cannot confirm this is the same author.”; “Revoked permissions”, every grant struck through; **Re-add** and **Remove…**, which opens the Remove dApp sheet.',
          covers: ['notice.key-change', 'prompt.remove'],
          guide: 'key-change',
        },
        {
          id: 'previous-build',
          title: 'What the previous build left',
          steps: [
            [
              say('After **Re-add** and **Add** on that warning:'),
              details('signed'),
              page('freedom://files'),
            ],
          ],
          see: 'A “Previous build” row with **Export** and **Delete** only, in the Safe tile and, under its own heading beneath the table, in the explorer.',
          covers: ['details.previous-build', 'explorer.previous-build'],
          guide: 'previous-build',
        },
        {
          id: 'remove',
          title: 'Remove dApp',
          steps: [
            details('prompts'),
            say('press the red **Remove** under Settings; **Cancel** keeps the dApp'),
          ],
          see: 'In the pane, titled “Remove dApp”, naming the dApp. One table: Action “Delete dApp & data”, then a row per thing deleted, each with its provider’s tag, its figures and a checkbox; an amber box “Deleted data cannot be recovered. …”; **Cancel** and a red-outlined **Remove**.',
          covers: ['prompt.remove', 'details.remove'],
          guide: 'remove-dapp',
        },
      ],
    },
    {
      id: 'prompts',
      title: 'Prompts',
      intro:
        'Each is raised by a call of the Prompt lab, which must hold the permission the call uses. A Swarm or Radicle call asks only while **Auto-approve** is unticked on its row of the details page. In a line of the Agent’s, step 2 hands every open Prompt lab tab to the Agent and step 3 runs the call there; any other line’s link takes them back first.',
      lines: [
        {
          id: 'storage',
          title: 'Storage prompt',
          steps: [
            act('Allowance to 1 KB', 'allowance', { label: 'prompts', bytes: 1024 }),
            { label: 'Open Prompt lab', dapp: 'prompts', mark: 'file-big' },
            say(
              'press the outlined **Write over the allowance** yourself: this prompt only follows a press on the page'
            ),
          ],
          see: 'Titled “More storage”: a table with Provider (the Files tag), Action “Increase storage”; a slider from the current allowance (1 KB, “current”) over 1, 2, 4 and 8 GB; **Reject** and **Allow**.',
          covers: ['prompt.storage'],
          guide: 'storage-prompt',
        },
        {
          id: 'unlock',
          title: 'Unlock prompt',
          steps: [LOCK, press('prompts', 'safe-get', 'Read the value')],
          see: 'Titled “Unlock”: the dApp’s icon, “Unlock your identity”, “for dev:prompts:…”, Touch ID where this computer has it, the password, **Cancel** and **Unlock**.',
          covers: ['prompt.unlock'],
          guide: 'locked-call',
        },
        {
          id: 'unlock-background',
          title: 'Unlock, for a background tab',
          steps: [
            LOCK,
            press('prompts', 'safe-get-later', 'Read in 5 s'),
            say('switch to another tab at once, wait, switch back'),
          ],
          see: 'Coming back shows the unlock prompt; unlocked from the pane on the other tab instead, the read completes by itself.',
          covers: ['prompt.unlock-background'],
          guide: 'locked-background',
        },
        {
          id: 'custody-file',
          title: 'Agent in control: a file write',
          steps: [...HOLD, inHeld('file-text', 'Write a shared text')],
          see: 'The write asks (“Write a file”) with Provider, Action, File, Type, Size and Visibility, and its content under “Content”; **Reject** fails it with `4100 agent_custody`.',
          covers: ['prompt.custody-write'],
          guide: 'agent-files',
        },
        {
          id: 'custody-safe-write',
          title: 'Agent in control: a Safe write',
          steps: [...HOLD, inHeld('safe-set', 'Set a value')],
          see: 'The write prompt, “Safe write”, shows Provider, Action “Write a value” and Size, never the key or the value; its (i) says so.',
          covers: ['prompt.custody-write'],
          guide: 'agent-safe',
        },
        {
          id: 'custody-safe-read',
          title: 'Agent in control: a Safe read',
          steps: [...HOLD, inHeld('safe-get', 'Read the value')],
          see: 'Titled “Safe read”, with the blue “Agent in control” tag: Provider (the Safe tag), Action “Read values”, and an amber box of two sentences, each with its sign; **Reject** and **Allow**, which then holds for as long as the Agent has the tab.',
          covers: ['prompt.custody-safe-read'],
          guide: 'agent-safe',
        },
        {
          id: 'custody-per-call',
          title: 'Agent in control: a per-call prompt',
          needs: 'swarm',
          steps: [
            ...HOLD,
            [inHeld('swarm-publish', 'Publish'), inHeld('radicle-issue', 'Open an issue')],
          ],
          see: 'It asks in spite of Auto-approve, with the “Agent in control” tag and no Auto-approve row; refusing it is `4100 agent_custody`. The issue prompt shows the issue’s text.',
          covers: ['prompt.per-call-swarm', 'prompt.per-call-radicle', 'prompt.per-call-auto'],
          guide: 'agent-swarm',
        },
        {
          id: 'custody-off',
          title: 'Agent control switched off',
          steps: [
            details('prompts'),
            say('switch **Allow Freedom Agent control** off under Settings'),
            ...HOLD,
            inHeld('safe-set,safe-get,file-text', 'set a value, read it, write a file'),
          ],
          see: 'In the held tab each of them fails at once with `4100 agent_custody` and no prompt is drawn. Switch the setting on again afterwards.',
          covers: ['details.agent-control'],
          guide: 'agent-control-off',
        },
        {
          id: 'custody-release',
          title: 'The tab taken back',
          steps: [RELEASE, inHeld('file-text,safe-get', 'write a file, read the Safe')],
          see: 'Nothing asks any more, and the banner is purple again.',
          covers: ['agent.held-tab'],
          guide: 'agent-release',
        },
        {
          id: 'swarm-publish',
          title: 'Swarm: publish',
          needs: 'swarm',
          steps: [press('prompts', 'swarm-publish', 'Publish')],
          see: 'Drawn in the dApps pane with the dApp’s header (“wants to publish”) and one table: Provider (the Swarm tag), Action, then what is sent (type, size), then **Auto-approve**, off; **Reject** and **Allow**, nothing more specific.',
          covers: ['prompt.per-call', 'prompt.per-call-swarm', 'prompt.per-call-auto'],
          guide: 'swarm-prompts',
        },
        {
          id: 'swarm-files',
          title: 'Swarm: publish files',
          needs: 'swarm',
          steps: [press('prompts', 'swarm-files', 'Publish files')],
          see: 'The same table with Action “Publish files”: the number of files, their paths, the index document and the size.',
          covers: ['prompt.per-call-swarm'],
          guide: 'swarm-prompts',
        },
        {
          id: 'swarm-feed-create',
          title: 'Swarm: create a feed',
          needs: 'swarm',
          steps: [press('prompts', 'swarm-feed-create', 'Create a feed')],
          see: 'Header “wants to create a Feed”; Action “Create a Feed” and the feed’s name, `prompt-lab`.',
          covers: ['prompt.per-call-swarm'],
          guide: 'swarm-prompts',
        },
        {
          id: 'swarm-feed-write',
          title: 'Swarm: write to a feed',
          needs: 'swarm',
          steps: [press('prompts', 'swarm-feed-write', 'Write to the feed')],
          see: 'Action “Write a Feed entry”, the feed and the size. The feed is the one the line above creates.',
          covers: ['prompt.per-call-swarm'],
          guide: 'swarm-prompts',
        },
        {
          id: 'swarm-chunk',
          title: 'Swarm: sign a chunk',
          needs: 'swarm',
          steps: [press('prompts', 'swarm-chunk', 'Sign a chunk')],
          see: 'Header “wants to sign a chunk”; Action “Sign a chunk”, the identifier and the size.',
          covers: ['prompt.per-call-swarm'],
          guide: 'swarm-prompts',
        },
        {
          id: 'swarm-message',
          title: 'Swarm: send a message',
          needs: 'swarm',
          steps: [press('prompts', 'swarm-message', 'Send a message')],
          see: 'Header “wants to send a message”; Action “Broadcast a message”, the topic and the size.',
          covers: ['prompt.per-call-swarm'],
          guide: 'swarm-prompts',
        },
        {
          id: 'radicle-seed',
          title: 'Radicle: seed',
          needs: 'radicle',
          steps: [press('prompts', 'radicle-seed', 'Seed the test repository')],
          see: 'Drawn in the dApps pane as the Swarm ones are: Provider (the Radicle tag), Action, the repository, and Auto-approve, off.',
          covers: ['prompt.per-call', 'prompt.per-call-radicle'],
          guide: 'radicle-prompts',
        },
        {
          id: 'radicle-unseed',
          title: 'Radicle: stop seeding',
          needs: 'radicle',
          steps: [press('prompts', 'radicle-unseed', 'Stop seeding it')],
          see: 'The same table for stopping, with its Auto-approve row while the lab seeded the repository itself (the line above).',
          covers: ['prompt.per-call-radicle'],
          guide: 'radicle-prompts',
        },
        {
          id: 'radicle-unseed-own',
          title: 'Radicle: stop seeding a repository you seeded',
          needs: 'radicle',
          steps: [
            { label: 'The test repository', rad: true },
            say('seed it with the button on Freedom’s own page'),
            press('prompts', 'radicle-unseed', 'Stop seeding it'),
          ],
          see: 'The unseed prompt has no Auto-approve row, and its Action’s (i) says you seeded this repository yourself, so unseeding it always asks.',
          covers: ['prompt.per-call-radicle', 'prompt.per-call-auto'],
          guide: 'radicle-user-seeded',
        },
        {
          id: 'radicle-issue',
          title: 'Radicle: open an issue',
          needs: 'radicle',
          steps: [press('prompts', 'radicle-issue', 'Open an issue')],
          see: 'The issue prompt shows the title, the labels and the whole description, and its Action’s (i) says writes can’t be recalled once announced.',
          covers: ['prompt.per-call-radicle'],
          guide: 'radicle-prompts',
        },
        {
          id: 'shipped-swarm',
          title: 'Freedom’s own Swarm prompt, on a site that is not a dApp',
          needs: 'swarm',
          steps: [
            open('legacy'),
            say('press **window.swarm.requestAccess**, approve, then **Publish**'),
          ],
          see: 'The prompts and the permission screen of Freedom as it ships.',
          covers: ['shipped.swarm-site'],
          guide: 'swarm-site',
        },
        {
          id: 'shipped-manage',
          title: 'The wallet’s Swarm row for an added dApp',
          needs: 'swarm',
          steps: [
            open('prompts'),
            say('on the sidebar’s **Wallet** tab click the row “Publishing via Swarm”'),
          ],
          see: '“Managed in dApps” with the dApp’s name in place of the switches, and **Open dApp details**.',
          covers: ['shipped.swarm-manage'],
          guide: 'swarm-manage',
        },
        {
          id: 'agent-add',
          title: 'The Agent’s add approval',
          steps: [
            act('Connect the scripted Agent', 'model'),
            say(
              'turn both Agent switches on in the pane’s **Settings**; open the Agent from a new empty tab and say “add a file”'
            ),
          ],
          see: 'The approval names the file, its type and size; a later one says it replaces a file the Agent added before.',
          covers: ['agent.add-approval'],
          guide: 'agent-add',
        },
        {
          id: 'agent-tools',
          title: 'The Agent lists and reads shared files',
          steps: [
            act('Connect the scripted Agent', 'model'),
            say('with the switches on, say “list files”, then “read a file”'),
          ],
          see: 'Shared files only, none with a **DEV** tag; the session log in the pane has a line by **Agent** for the conversation, under the **Files** label.',
          covers: ['agent.tools'],
          guide: 'agent-read',
        },
        {
          id: 'agent-hold',
          title: 'A tab the Agent opened itself',
          steps: [
            act('Connect the scripted Agent', 'model'),
            say('say “hold prompts”, then switch to the tab it opened'),
          ],
          see: 'The same blue label and banner, “Agent in control”; the Agent’s badge in the tab strip takes the tab back.',
          covers: ['agent.held-tab'],
          guide: 'agent-safe',
        },
      ],
    },
    {
      id: 'looks',
      title: 'Looks and edges',
      lines: [
        {
          id: 'themes',
          title: 'Light and dark',
          steps: [
            page('freedom://settings'),
            say('switch the theme, then look at the pane, a sheet, a notice and the pages again'),
          ],
          see: 'Everything is readable; warnings, tags and buttons keep their contrast.',
          covers: ['look.themes'],
          guide: 'look-themes',
        },
        {
          id: 'narrow',
          title: 'A narrow window',
          steps: [
            [open('prompts'), page('freedom://files'), details('prompts')],
            say('make the window as narrow as it goes, with the sidebar open'),
          ],
          see: 'Below about 720 pixels the label shrinks to **d**, same colour; tables scroll or wrap, nothing is cut off and no button is out of reach.',
          covers: ['look.narrow', 'indicator.narrow'],
          guide: 'look-narrow',
        },
        {
          id: 'private',
          title: 'A private window',
          steps: [say('Open a private window and go to `{prompts}`')],
          see: 'No **dApp** label, no dApps pane, and the page says `window.dapp` is absent.',
          covers: ['look.private'],
          guide: 'look-private',
        },
      ],
    },
    {
      id: 'reset',
      title: 'Reset',
      intro:
        'What the lines above leave behind. A lock is undone by **Unlock** in the pane or on the next prompt. To have every test dApp “not added” again, **Wipe dev data** in the pane’s Developer settings deletes all of them with their files.',
      lines: [
        {
          id: 'reset-all',
          title: 'All four below',
          steps: [
            {
              label: 'Reset',
              actions: [
                RELEASE,
                act('allowance', 'allowance', { label: 'prompts', bytes: GiB }),
                serve('Changing dapp', 'changing', 'base'),
                serve('Signed check', 'signed', 'base'),
              ],
            },
          ],
          see: 'Takes about ten seconds: the launcher waits five after each change of manifest, as long as Freedom keeps the old one.',
          covers: [],
        },
        {
          id: 'reset-agent',
          title: 'The Agent’s hold',
          steps: [RELEASE],
          see: 'Every Prompt lab tab is yours again; its banner is purple after a reload.',
          covers: [],
        },
        {
          id: 'reset-allowance',
          title: 'The Prompt lab’s allowance',
          steps: [act('Allowance back to 1 GB', 'allowance', { label: 'prompts', bytes: GiB })],
          see: 'The Files tile of its details page reads “of 1 GB” again.',
          covers: [],
        },
        {
          id: 'reset-changing',
          title: 'Changing dapp’s manifest',
          steps: [serve('Serve its own manifest', 'changing', 'base')],
          see: 'Version 1.0.0 again. For an added Changing dapp that accepted another version this is one more update to review.',
          covers: [],
        },
        {
          id: 'reset-signed',
          title: 'Signed check’s manifest',
          steps: [serve('Serve its own manifest', 'signed', 'base')],
          see: 'A signing-key warning that waits stays until it is answered; once a rotated or another key was accepted, its own manifest is itself another key.',
          covers: [],
        },
        {
          id: 'reset-budgets',
          title: 'The call budgets',
          steps: [act('Empty the call budgets', 'budgets')],
          see: 'For when a fixture’s calls are refused as rate limited after many presses.',
          covers: [],
        },
        {
          id: 'reset-identity',
          title: 'The identity set aside',
          steps: [act('Bring the first identity back', 'old-identity')],
          see: 'Freedom restarts with the identity that was set aside; a second one made meanwhile is dropped.',
          covers: [],
          guide: 'new-identity',
        },
      ],
    },
  ];

  /**
   * What no line can show. `id` is the UI_INVENTORY key, where the inventory
   * has one; the others are the surfaces steps.js itself leaves out.
   */
  const NOT_REACHABLE = [
    {
      id: 'launcher.empty',
      what: 'The launcher with no dApps: “No dApps yet”',
      why: 'Only a profile with no dApp at all shows it: `npm run guide:dapps -- --fresh`, create the identity, then freedom://dapps.',
    },
    {
      id: 'explorer.empty',
      what: 'Files with no files: “No files yet”',
      why: 'Only a profile with no file at all shows it: the same fresh profile, then freedom://files.',
    },
    {
      what: 'The banner’s Provider unavailable state',
      why: 'The one way to make a provider unavailable here, turning the identity wallet off, takes the sidebar away with it.',
    },
    {
      what: 'The wider-scope row of a sheet or notice',
      why: 'No capability carries a scope in this revision.',
    },
    { what: 'The “experimental” tag', why: 'No provider is experimental.' },
    {
      what: 'The “damaged” lines of a store',
      why: 'Nothing here damages a store.',
    },
  ];

  const lines = () => SECTIONS.flatMap((s) => s.lines);
  /** Every control of a line, whichever step it is in. */
  const controls = (line) => (line.steps || []).flat();
  /** The fixtures an Agent line hands to the Agent. */
  const handedOver = () => [
    ...new Set(
      lines()
        .flatMap(controls)
        .filter((c) => c.action === 'custody' && c.args.held)
        .map((c) => c.args.label)
    ),
  ];
  /** The name of the tab every fixture link leads into. */
  const TAB = 'surface';

  // -- the page -----------------------------------------------------------------

  const WORKING = {
    variant: 'about 5 s…',
    restart: 'Freedom restarts…',
    'new-identity': 'Freedom restarts…',
    'old-identity': 'Freedom restarts…',
  };

  /** Draws the list in `doc` and wires it to the launcher; resolves once drawn. */
  async function mount(doc, win) {
    const $ = (id) => doc.getElementById(id);
    const port = win.location.port || '80';
    const origin = (dapp) => `http://${dapp}.localhost:${port}/`;
    let session = null; // the launcher's state, or null without it

    const el = (tag, cls, text) => {
      const n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    };
    /** `code` and **bold**, nothing else; `{label}` is that fixture's address. */
    const rich = (tag, cls, text) => {
      const n = el(tag, cls);
      const whole = text.replace(/\{([a-z]+)\}/g, (_m, dapp) => origin(dapp));
      for (const part of whole.split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
        if (part.startsWith('`')) n.appendChild(el('code', null, part.slice(1, -1)));
        else if (part.startsWith('**')) n.appendChild(el('b', null, part.slice(2, -2)));
        else n.appendChild(doc.createTextNode(part));
      }
      return n;
    };

    async function ctl(name, body) {
      const res = await win.fetch(`/_ctl/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Guide': '1' },
        body: JSON.stringify(body || {}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      return json.result;
    }

    async function readSession() {
      try {
        const res = await win.fetch('/_ctl/state', { cache: 'no-store' });
        session = res.ok ? await res.json() : null;
      } catch {
        session = null; // served without the launcher
      }
      const now = $('now');
      if (!now) return;
      const serving = (label) => {
        const name = session?.variants?.[label]?.current || 'base';
        return name === 'base' ? 'its own manifest' : `“${name}”`;
      };
      now.textContent = session
        ? `Served now: Changing dapp ${serving('changing')}, Signed check ${serving('signed')}.${
            session.identitySetAside ? ' An identity is set aside.' : ''
          }`
        : '';
    }

    /** Takes back what the Agent's lines handed over; a call that hangs is not waited for. */
    const letGo = () =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        Promise.all(
          handedOver().map((label) => ctl('custody', { label, held: false }).catch(() => {}))
        ).then(() => {
          clearTimeout(timer);
          resolve();
        });
      });

    /** Where a link leads, or why it cannot. */
    function address(link) {
      if (link.dapp) {
        const hash = link.run ? `#run=${link.run}` : link.mark ? `#mark=${link.mark}` : '';
        return { href: origin(link.dapp) + hash };
      }
      if (link.url) return { href: link.url };
      if (link.details)
        return { href: `freedom://dapps/${encodeURIComponent(`dev:${link.details}:${port}`)}` };
      const gone = (stack) => ({ why: stack?.reason || 'the launcher is not running' });
      if (link.rad) {
        const stack = session?.stacks?.radicle;
        return stack?.rid ? { href: stack.rid } : gone(stack);
      }
      const stack = session?.stacks?.[link.swarm ? 'swarm' : 'ipfs'];
      if (!stack?.ok) return gone(stack);
      if (link.swarm) return { href: `bzz://${stack.refs[link.swarm]}/` };
      return { href: link.ipfs === 'name' ? `ipns://${stack.name}/` : `ipfs://${stack.base}/` };
    }

    /** Runs `job` for a button, with what became of it written beside it. */
    async function report(button, status, job, working) {
      button.disabled = true;
      status.className = 'status';
      status.textContent = working || '…';
      try {
        status.textContent = await job();
        status.className = 'status ok';
      } catch (err) {
        status.textContent = err.message;
        status.className = 'status bad';
      }
      button.disabled = false;
    }

    function linkNodes(link) {
      const t = address(link);
      if (!t.href) {
        const b = el('button', null, link.label);
        b.disabled = true;
        b.title = t.why;
        return [b, el('span', 'status', t.why)];
      }
      // Freedom's own pages and dweb addresses are opened by the launcher, as
      // buttons: Freedom handles a click on such a link in a page by itself,
      // and the two together would open the tab twice.
      if (!t.href.startsWith('http') && session) {
        const b = el('button', 'open', link.label);
        const status = el('span', 'status');
        b.title = t.href;
        b.onclick = () => report(b, status, () => ctl('open', { target: t.href }).then(() => ''));
        return [b, status];
      }
      const a = el('a', 'open', link.label);
      a.href = t.href;
      a.title = t.href;
      if (!link.dapp) {
        a.target = '_blank';
        a.rel = 'noopener';
        return [a];
      }
      // Every test dapp opens in one tab: Freedom leads a link with a named
      // target into the tab that has the name. A sheet left waiting there
      // goes with its page; in a tab of its own it would hold back the next
      // line's, since a window shows one sheet at a time. It is also what
      // runs an Agent line's call in the tab its step before handed over. A
      // fresh query makes it a load each time, never a move within the page,
      // so a prompt answered once is asked again.
      a.target = TAB;
      a.addEventListener('click', (event) => {
        const at = new URL(t.href);
        at.search = `?t=${Date.now()}`;
        a.href = at.href;
        // Without the launcher nothing holds a tab: the browser follows the link.
        if (!session || link.held) return undefined;
        // A hold an Agent line left on the tab would go with it to this line.
        event.preventDefault();
        return letGo().then(() => win.open(at.href, TAB));
      });
      return [a];
    }

    function actionNodes(step) {
      const b = el('button', 'act', step.label);
      const status = el('span', 'status');
      const list = step.actions || [step];
      b.disabled = !session;
      if (!session) b.title = 'Needs npm run guide:dapps';
      b.onclick = () =>
        report(
          b,
          status,
          async () => {
            let nothing = 0;
            for (const a of list) {
              try {
                await ctl(a.action, a.args);
              } catch (err) {
                if (!a.unless || !err.message.includes(a.unless)) {
                  throw list.length > 1 ? new Error(`${a.label}: ${err.message}`) : err;
                }
                nothing++;
              }
            }
            await readSession();
            return nothing === list.length ? 'nothing to do' : 'done';
          },
          list.map((a) => WORKING[a.action]).find(Boolean)
        );
      return [b, status];
    }

    const controlNodes = (c) =>
      c.say ? [rich('span', 'say', c.say)] : c.action || c.actions ? actionNodes(c) : linkNodes(c);

    function lineNode(line) {
      const box = el('article', line.unreachable ? 'line unreachable' : 'line');
      box.id = `line-${line.id}`;
      const head = el('h3', null, line.title);
      if (line.guide) {
        const more = el('a', 'more', 'guide');
        more.href = `./#${line.guide}`;
        more.target = '_blank';
        more.rel = 'noopener';
        more.title = 'This surface in the guide, with everything to do and to see';
        head.append(doc.createTextNode(' '), more);
      }
      const how = el('div', 'how');
      box.append(head, how);
      if (line.unreachable) {
        how.appendChild(rich('p', 'see muted', `Cannot be shown here. ${line.unreachable}`));
        return box;
      }
      const stack = line.needs && session?.stacks?.[line.needs];
      if (line.needs && !stack?.ok)
        how.appendChild(
          el(
            'p',
            'unavailable',
            `Needs the local ${line.needs} network: ${stack?.reason || 'the launcher is not running'}.`
          )
        );
      const steps = el('ol', line.steps.length > 1 ? 'steps numbered' : 'steps');
      for (const step of line.steps) {
        const li = el('li');
        li.append(...[step].flat().flatMap(controlNodes));
        steps.appendChild(li);
      }
      how.append(steps, rich('p', 'see muted', line.see));
      return box;
    }

    await readSession();
    if ($('alone')) $('alone').hidden = Boolean(session);
    const list = [];
    const nav = [];
    for (const section of SECTIONS) {
      const box = el('section');
      box.id = section.id;
      box.appendChild(el('h2', null, section.title));
      if (section.intro) box.appendChild(rich('p', 'muted', section.intro));
      box.append(...section.lines.map(lineNode));
      list.push(box);
      const a = el('a');
      a.href = `#${section.id}`;
      a.append(el('span', null, section.title), el('span', 'count', String(section.lines.length)));
      nav.push(a);
    }
    const last = el('section');
    last.id = 'not-reachable';
    last.append(
      el('h2', null, 'Not reachable here'),
      ...NOT_REACHABLE.map((n) => {
        const box = el('article', 'line unreachable');
        const how = el('div', 'how');
        how.appendChild(rich('p', 'see muted', n.why));
        box.append(el('h3', null, n.what), how);
        return box;
      })
    );
    const a = el('a');
    a.href = '#not-reachable';
    a.append(
      el('span', null, 'Not reachable here'),
      el('span', 'count', String(NOT_REACHABLE.length))
    );
    $('list').replaceChildren(...list, last);
    $('nav').replaceChildren(...nav, a);
    // The address may name a section or a line that did not exist when it was read.
    if (win.location.hash.length > 1)
      doc.getElementById(win.location.hash.slice(1))?.scrollIntoView?.();
  }

  return { SECTIONS, NOT_REACHABLE, NAMES, TAB, lines, controls, handedOver, mount };
});
