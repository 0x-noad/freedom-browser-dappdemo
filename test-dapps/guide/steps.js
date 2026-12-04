// The manual test, as data: sections of steps, each with what to open, what
// to do and what to see. Read by the guide page as a script, and by the
// report and the coverage test (guide.test.js) as a module.
//
// A link is one of
//   { label, dapp }      a fixture, http://<dapp>.localhost:<port>/
//   { label, url }       any address
//   { label, details }   the details page of a fixture's dapp
//   { label, swarm }     a fixture published to the local Swarm
//   { label, ipfs }      'base' (by CID) or 'name' (by IPNS name)
//   { label, rad: true } the test repository on Freedom's Radicle page
// An action is { label, action, args } (control.js). `needs` names the local
// network a step cannot run without. `covers` are ids of UI_INVENTORY.

(function (root, factory) {
  const value = factory();
  if (typeof module === 'object' && module.exports) module.exports = value;
  else root.guideSteps = value;
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Every screen, prompt and state of the fork's UI; the test asserts each is
   * covered. Not here because nothing can bring it about in this revision: the
   * wider-scope row of a sheet or notice (no capability carries a scope), the
   * "experimental" tag (no provider is), the "damaged" lines of a store, and
   * the banner's Provider unavailable state: the one way to make a provider
   * unavailable here, turning the identity wallet off, takes the sidebar away
   * with it (the label's red is all that shows).
   */
  const UI_INVENTORY = {
    'indicator.hidden': 'no label on a site that is not on a dapp scheme',
    'indicator.grey': 'grey: a dapp-scheme or dev site with no valid manifest',
    'indicator.yellow': 'yellow: not added, or paused',
    'indicator.connected': 'purple: connected',
    'indicator.orange': 'orange: no identity, the first unlock, a request or an update waits',
    'indicator.red': 'red: a signing-key warning, an unreadable build, a newer spec',
    'indicator.blue': 'blue: Freedom Agent holds the tab',
    'indicator.narrow': 'just d on a narrow window',
    'indicator.click': 'clicking it opens the pane and recalls a request',
    'banner.not-dapp': 'Not a dApp, the state row alone',
    'banner.not-added': 'Not connected, with Add',
    'banner.waiting': 'Action required, with Show',
    'banner.connected': 'Connected; Details, Pause, Files',
    'banner.paused': 'Paused, with Resume',
    'banner.update': 'Update waiting, with Review',
    'banner.key-change': 'Signing key changed, with Review',
    'banner.error-reading': 'Error reading this dApp',
    'banner.needs-newer': 'Update Freedom, Requires Freedom BrowserSpec vN',
    'banner.agent': 'Agent in control',
    'pane.setup': 'the create identity screen alone, before an identity exists',
    'pages.setup': 'the create identity screen on the pages',
    'pane.summary': 'three figures; the first and the third open their pages',
    'pane.sections': 'five collapsible headers, kept per profile',
    'pane.sealed': 'the unlock screen alone, until the first unlock',
    'pane.log': 'the Session log section: each line its time and who acted, then Label: action',
    'log.page': 'freedom://dapps/log: the whole log in one window, the latest session open at its bottom',
    'log.sessions': 'an earlier session on the log page: one line that opens in place',
    'log.filters': 'the log page’s search as you type, Type and Who dropdowns',
    'log.export': 'the log page’s Export, as JSON lines',
    'pane.list': 'the dApps list: a state dot over each icon, DEV tags',
    'pane.cap': 'Total dApp storage',
    'pane.locked': 'locked after the first unlock: the pane stays open',
    'pane.notes': 'the (i) notes, and Dismissed messages with Restore',
    'pane.agent-switches': 'the Freedom Agent switches',
    'pane.developer': 'Developer settings, the DEV tag and Wipe dev data',
    'prompt.consent': 'the sheet, first time',
    'prompt.consent-change': 'Permissions update: Existing and Requested permissions',
    'prompt.consent-disclosures': 'the (i) lines of the Files, Swarm publish and Radicle rows',
    'prompt.consent-toggles': 'provider tags and toggles, on by default; no always-allow on a sheet',
    'prompt.consent-note': 'the standing note on a sheet, dismissed with its X',
    'prompt.consent-decline': 'Decline, and the refusals after it',
    'prompt.consent-ungrantable': 'a row tagged Other, its toggle locked',
    'prompt.consent-signed': 'the signed tag',
    'prompt.consent-unsigned': 'the unsigned tag and warning',
    'prompt.consent-needs-newer': 'the Requires Freedom marker',
    'prompt.consent-raw-key': 'a raw key, cut short, with a copy button',
    'prompt.consent-back': 'Back keeps the request waiting',
    'prompt.consent-background': 'a request from a background tab',
    'prompt.consent-busy': 'a second request while a sheet is open',
    'prompt.create-identity': 'the create identity step',
    'prompt.unlock': 'the unlock prompt of a call',
    'prompt.unlock-background': 'a call waiting for an unlock elsewhere',
    'prompt.storage': 'the storage prompt and its slider',
    'prompt.custody-write': 'a write on a tab the Agent holds',
    'prompt.custody-safe-read': 'the first safe read on a tab the Agent holds',
    'prompt.per-call': 'a per-call prompt: Provider, Action, the call’s facts, Reject and Allow',
    'prompt.per-call-auto': 'the Auto-approve row, and setting it from a prompt',
    'prompt.per-call-swarm': 'publish, feed, signing and message prompts',
    'prompt.per-call-radicle': 'seed, unseed and write prompts',
    'prompt.remove': 'Remove dApp, asked in the pane',
    'notice.update': 'Update',
    'notice.update-rows': 'Requested and Relinquished permissions in the notice',
    'notice.signing': 'the Signing row: same key, rotated, not signed',
    'notice.references': 'the Build row and the previous reference behind its (i)',
    'notice.tab': 'a notice hides with its tab and comes back with it',
    'notice.key-change': 'Signing key changed: Revoked permissions, Re-add… and Remove…',
    'notice.missing': 'Update failed: no manifest',
    'notice.invalid': 'Update failed: an invalid manifest',
    'launcher.empty': 'No dApps yet',
    'launcher.tiles': 'tiles: the icon with its state dot, then name, key and version; DEV tags, no heading',
    'launcher.search': 'the launcher’s search, Log and Files',
    'launcher.dots': 'the state dot on a tile’s icon, and no badge',
    'details.title': 'the head of the About tile: state dot, signed tag, key with a copy button, Pause, Launch',
    'details.dapp': 'the About tile',
    'details.links': 'homepage, source and author links',
    'details.rows': 'Permissions: a switch per row, Auto-approve where eligible',
    'details.pause': 'Pause and Resume, for the whole dApp',
    'details.activity': 'the Activity log: the latest visits, and History ↗',
    'details.pending': 'the pending line',
    'details.safe': 'the Safe tile',
    'details.safe-locked': 'the Safe tile while locked',
    'details.files': 'the Files tile and the allowance arrows',
    'details.greyed': 'a provider’s tile greyed while none of its permissions is on',
    'details.swarm': 'the Swarm tile',
    'details.radicle': 'the Radicle tile',
    'details.unknown-provider': 'a provider this browser lacks: no tile and no row',
    'details.wallet': 'the Wallet tile',
    'details.previous-build': 'data held from a previous build',
    'details.previous-identity': 'data of a previous identity',
    'details.settings': 'Settings on the details page: Allow Freedom Agent control, Export, Remove',
    'details.agent-control': 'Allow Freedom Agent control off: refused on a tab the Agent holds',
    'details.remove': 'Remove this dApp and Export this dApp’s data, in Settings',
    'details.not-found': 'No such dapp',
    'explorer.empty': 'No files yet',
    'explorer.list': 'one table: search and one Filter (Author and Location); a heading sorts, its third click clears; folders first',
    'explorer.icons': 'the first column: a tinted icon for what each row is',
    'explorer.author': 'Author: an icon and one word (User, Agent, dApp); a dApp’s is a link to its details page',
    'explorer.inspector': 'a file’s facts on its name',
    'explorer.toolbar': 'no tick boxes and no selection: the toolbar is Add and Export',
    'explorer.mark': 'Mark `shared` and Mark `private`, in a row’s menu',
    'explorer.publish': 'Publish to Swarm, in a row’s menu: the file staged on freedom://publish',
    'explorer.copy': 'Copy, in a row’s menu: the file itself on the clipboard',
    'explorer.export': 'Export: all the files, or the ones shown',
    'explorer.delete': 'Delete, last in a row’s menu, and its confirm',
    'explorer.add': 'Add',
    'explorer.location': 'Location in icons: a blue padlock, Swarm, Radicle, or none',
    'explorer.folders': 'the repositories dApps seeded, as folders: Open, Copy, Delete',
    'explorer.dev': 'the DEV tag after a development row’s name, “(DEV)” in a dev author’s tooltip, and the development pool’s usage on the pool’s line',
    'explorer.storage': 'the pool’s usage line',
    'explorer.sealed': 'the locked screen alone while sealed',
    'explorer.previous-build': 'Previous build rows',
    'explorer.previous-identity': 'the previous identity entry',
    'shipped.swarm-manage': 'Managed in dApps',
    'shipped.swarm-site': 'the shipped Swarm prompt on a site that is not a dapp',
    'shipped.wallet': 'wallet prompts',
    'agent.add-approval': 'the Agent’s add approval',
    'agent.tools': 'the Agent lists and reads shared files',
    'agent.held-tab': 'a tab the Agent holds, and taking it back',
    'look.themes': 'light and dark',
    'look.narrow': 'a narrow window',
    'look.private': 'a private window',
  };

  const SECTIONS = [
    {
      id: 'start',
      title: '1. Before an identity',
      intro:
        'This profile starts empty: no identity, no dapps, the development realm on. Take the sections in order the first time; later ones build on earlier ones.',
      steps: [
        {
          id: 'pane-setup',
          title: 'The pane without an identity',
          covers: ['pane.setup', 'indicator.grey'],
          open: [{ label: 'A site without a manifest', dapp: 'nomanifest' }],
          do: [
            'Open the sidebar and pick the **dApps** tab.',
            'Press **Create identity**, close the setup; press **Import a recovery phrase**, close it again.',
          ],
          see: [
            'Only the **Wallet** and **dApps** tabs.',
            'The pane is one screen: a key, **Identity needed**, “Create an identity to use dApps”, **Create identity** and **Import a recovery phrase**. No banner, no section, no setting.',
            'Create identity opens Freedom’s identity setup; Import opens it on its recovery-phrase step.',
            'The **dApp** label is there and grey: this site has no manifest.',
          ],
        },
        {
          id: 'pages-empty',
          title: 'The pages without an identity',
          covers: ['pages.setup'],
          open: [
            { label: 'freedom://dapps', url: 'freedom://dapps' },
            { label: 'freedom://dapps/log', url: 'freedom://dapps/log' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: ['On one of them press **Create identity**, then close the setup.'],
          see: [
            'Each shows a key, **Identity needed**, “Create an identity to use dApps” and **Create identity**, centred, and nothing else: no page title, no list, no figure, no control.',
            'The button opens the same identity setup; closed unfinished, the page keeps its screen.',
          ],
        },
        {
          id: 'banner-create',
          title: 'A dapp without an identity',
          covers: ['indicator.orange', 'pane.setup'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['Click the **dApp** label.'],
          see: [
            'An orange **dApp** label in the address bar; its tooltip says “Identity needed”.',
            'The label opens the pane on the same create identity screen: no banner for this dapp either.',
          ],
        },
        {
          id: 'request-no-identity',
          title: 'A request without an identity',
          covers: ['prompt.create-identity'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Press **Request files**.',
            'In the pane, press **Create identity**, then close the setup without finishing it.',
            'Press **Request files** again.',
          ],
          see: [
            'The first press opens the dApps pane on the **Identity needed** screen. The identity setup does not open by itself, and the request waits.',
            'After the setup is closed, the first request fails with `4100 no_identity`.',
            'The second fails at once and nothing opens.',
          ],
        },
        {
          id: 'request-create',
          title: 'Create the identity from a request',
          covers: ['prompt.create-identity', 'prompt.consent'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Reload the Prompt lab and press **Request everything**. The pane shows **Identity needed**.',
            'Press **Create identity** in the pane and go through the setup. Pick any password and keep it for the rest of the test.',
          ],
          see: [
            'The consent sheet appears after the setup is finished, not behind it.',
            'Behind the sheet the pane has opened: no unlock screen comes between, and the session log starts with **new session**.',
            'Leave the sheet open for the next step.',
          ],
        },
        {
          id: 'pages-empty-after',
          title: 'The two pages while empty',
          covers: ['launcher.empty', 'explorer.empty'],
          open: [
            { label: 'freedom://dapps', url: 'freedom://dapps' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: ['Look at both, then go back to the Prompt lab’s tab.'],
          see: [
            'dApps: “0 dApps”, a search field, **Log** and **Files**, and “No dApps yet”.',
            'Files: “0 files · 0 B of 8 GB”, and “No files yet”, with **Add** and **Export** on the right.',
            'Back on the Prompt lab’s tab the sheet is still open.',
          ],
        },
      ],
    },
    {
      id: 'sheet',
      title: '2. The consent sheet',
      steps: [
        {
          id: 'sheet-first',
          title: 'The first sheet',
          covers: [
            'prompt.consent',
            'prompt.consent-disclosures',
            'prompt.consent-toggles',
            'prompt.consent-note',
            'prompt.consent-unsigned',
            'indicator.orange',
          ],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'With no sheet open, press **Request everything**.',
            'Press the (i) of a Files row, of “Publish from your node” and of the Radicle signing row.',
            'Press the X of the blue note, then bring it back with **Restore** under Settings in the pane.',
          ],
          see: [
            'The sheet is titled “Add dApp”. Its header: the icon, the name with a yellow **DEV** tag, under it the version tag and a red **unsigned** tag, then the key `dev:prompts:…` with a copy button.',
            'The description in quotes behind a bar, as the dApp’s own words.',
            '“Requested permissions”: nine rows, each tagged with its provider’s icon and name, its toggle on, its reason in quotes beneath.',
            'Each (i) opens a blue note under its row; no row has anything else to tick: no always-allow, and no postage line under the list.',
            'One amber box after the list: “This dApp is not signed by its author.”.',
            'The blue note “You can update permissions at any time in this dApp’s settings.” goes with its X and comes back with Restore.',
            '**Decline** and **Add**. The longest name, reason and description wrap without breaking the sheet.',
            'The **dApp** label is orange (“Action required”); it has no dot.',
          ],
        },
        {
          id: 'sheet-decline',
          title: 'Decline',
          covers: ['prompt.consent-decline', 'banner.not-added'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['Press **Decline**.', 'Press **Request files** four times.'],
          see: [
            'The request fails with `4001 user_rejected`.',
            'Every further request fails at once with no sheet; from the third on it says `cooldown`.',
            'The banner is yellow and says “Not connected”, “Add this dApp to connect it.”, with an arrow button named **Add**; its three icon buttons are greyed.',
          ],
        },
        {
          id: 'sheet-add',
          title: 'Add, with some rows refused',
          covers: ['prompt.consent', 'prompt.consent-toggles', 'indicator.connected', 'banner.connected'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Reload, press **Request everything**.',
            'Switch both Radicle rows off.',
            'Press **Add**, then **What do I hold?**',
          ],
          see: [
            'The log lists what you left on.',
            'The **dApp** label is purple.',
            'The banner is purple and says “Connected”, with no other line; its three icon buttons (Details, Pause, Files) are lit.',
          ],
        },
        {
          id: 'sheet-change',
          title: 'A later sheet',
          covers: ['prompt.consent-change'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Press **Request everything** again.',
            'Switch off one row under Existing permissions and one of the two Radicle rows, press **Add**.',
          ],
          see: [
            'The sheet is titled “Permissions update”, and under the name it says “is requesting additional permissions”.',
            '“Existing permissions”: the rows you hold, on, without their reason. “Requested permissions”, with a green **new** tag: the Radicle rows, on, with their reason.',
            'Afterwards the held row you switched off is gone, and of the Radicle rows only the one you left on is held.',
            'Pressing **Request files and safe** when exactly that is held shows no sheet.',
          ],
        },
        {
          id: 'sheet-back',
          title: 'Leave a sheet and come back',
          covers: ['prompt.consent-back', 'banner.waiting', 'indicator.click', 'indicator.orange'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Press **Request everything**, then the arrow at the top of the sheet.',
            'Press the arrow button (**Show**) in the banner.',
            'Close the sidebar, then click the **dApp** label.',
            'Reload the page while the sheet is open.',
          ],
          see: [
            'After the arrow the banner is orange and says “Action required”, “Answer this dApp’s request.”; the label is orange too.',
            'Both ways bring the same sheet back.',
            'Reloading closes the sheet.',
          ],
        },
        {
          id: 'sheet-background',
          title: 'A request from a background tab',
          covers: ['prompt.consent-background'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Another tab', dapp: 'nomanifest' },
          ],
          do: [
            'Press **Request in 5 s** and switch to another tab. Wait, then switch back.',
            'Switch away and back once more with the sheet open.',
          ],
          see: [
            'Nothing appears over the other tab.',
            'The sheet appears when you come back, hides when you leave and returns again.',
          ],
        },
        {
          id: 'sheet-busy',
          title: 'Two requests at once',
          covers: ['prompt.consent-busy'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['Press **Request twice at once**.'],
          see: ['One sheet. The second request fails with `4001 sheet_busy`.'],
        },
        {
          id: 'sheet-banner-add',
          title: 'Add from the banner',
          covers: ['banner.not-added', 'prompt.consent'],
          open: [{ label: 'Files check', dapp: 'files' }],
          do: [
            'Open the pane on Files check and press the arrow button (**Add**) in the banner, then **Add** on the sheet.',
          ],
          see: ['The same sheet as for a request, with everything the manifest declares.'],
        },
        {
          id: 'sheet-signed',
          title: 'A signed dapp',
          covers: ['prompt.consent-signed'],
          open: [{ label: 'Signed check', dapp: 'signed' }],
          do: [
            'Press **Request**, look, then **Add**.',
            'Press **Store a value and two files** for later.',
          ],
          see: ['A green **signed** tag under the name, beside the version, and no warning box.'],
        },
        {
          id: 'sheet-ungrantable',
          title: 'A provider this browser lacks',
          covers: ['prompt.consent-ungrantable'],
          open: [{ label: 'Changing dapp', dapp: 'changing' }],
          act: [
            {
              label: 'Serve the manifest with a camera',
              action: 'variant',
              args: { label: 'changing', name: 'unknown-provider' },
            },
          ],
          do: [
            'Press the action, reload Changing dapp, press the arrow button (**Add**) in the banner.',
            'Press the (i) of the last row, then **Decline**.',
          ],
          see: [
            'The last row is tagged **OTHER** in grey, under a warning sign, and reads `camera:capture`. Only its toggle is greyed, off and locked; the rows above it are as ever.',
            'Its (i): “The installed version of Freedom does not support the camera provider. As a result, this dApp may not work as intended.”',
          ],
        },
        {
          id: 'sheet-needs-newer',
          title: 'A dapp made for a newer Freedom',
          covers: ['prompt.consent-needs-newer', 'banner.needs-newer', 'indicator.red'],
          open: [{ label: 'Changing dapp', dapp: 'changing' }],
          act: [
            {
              label: 'Serve the manifest for a newer host',
              action: 'variant',
              args: { label: 'changing', name: 'needs-newer' },
            },
            {
              label: 'Back to its own manifest',
              action: 'variant',
              args: { label: 'changing', name: 'base' },
            },
          ],
          do: [
            'Press the first action, reload, look at the banner, press **Request** on the page, look at the sheet, **Decline**.',
            'Press the second action, reload, **Request**, **Add**, then **Store a file and a value**.',
          ],
          see: [
            'The banner and the label are red: “Update Freedom”, “Requires Freedom BrowserSpec v9.”, with no arrow button.',
            'The same words in the sheet’s warning box, under “This dApp is not signed by its author.”. (A release is named instead, “Requires Freedom Browser v…^”, once this build knows one that has that specification.) Nothing is blocked: the page’s own request still opens it.',
          ],
        },
        {
          id: 'sheet-raw-swarm',
          title: 'A raw Swarm address',
          needs: 'swarm',
          covers: ['prompt.consent-raw-key'],
          open: [{ label: 'Prompt lab on Swarm', swarm: 'prompts' }],
          do: [
            'Press **Request everything**. Press **Copy** beside the key. Press **Add**.',
            'Write a shared text and a picture there.',
          ],
          see: [
            'The key is cut short in the middle, with no **dev** tag.',
            '**Copy** copies the whole key and says “Copied” for a moment.',
          ],
        },
        {
          id: 'sheet-raw-ipfs',
          title: 'An IPFS address and an IPNS name',
          needs: 'ipfs',
          covers: ['prompt.consent-raw-key'],
          open: [
            { label: 'IPFS check by CID', ipfs: 'base' },
            { label: 'IPFS check by name', ipfs: 'name' },
          ],
          do: ['On each, press **Request files:own** and **Add**.'],
          see: [
            'Two dapps: the CID and the name are different keys, each cut short with **Copy**.',
          ],
        },
      ],
    },
    {
      id: 'pane',
      title: '3. The indicator and the pane',
      steps: [
        {
          id: 'pane-connected',
          title: 'A connected dapp',
          covers: ['banner.connected', 'indicator.connected'],
          open: [{ label: 'Files check', dapp: 'files' }],
          do: ['Press the first icon button (**Details**), then come back and press the third (**Files**).'],
          see: [
            'The three icon buttons are in the banner’s colour; hovering names them Details, Pause, Files.',
            'Details opens the dapp’s page in a new tab.',
            'Files opens the explorer filtered to this dapp.',
          ],
        },
        {
          id: 'pane-pause',
          title: 'Pause and resume',
          covers: ['banner.paused', 'indicator.yellow'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Press the pause icon in the banner, then **Write a shared text** on the page.',
            'Press the play icon (**Resume**) and write again.',
          ],
          see: [
            'Paused: the **dApp** label and the banner are yellow, the banner says “Paused”, “Click the play button to resume.”, and the write fails with `4100 disabled`.',
            'Resumed: it works with no sheet, and the banner is purple again.',
          ],
        },
        {
          id: 'pane-summary',
          title: 'The summary',
          covers: ['pane.summary'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['Click **Added dApps**, come back, click **Files storage**.'],
          see: [
            'Three figures and nothing else: **Added dApps**, **Safe storage**, and **Files storage** as used of the cap with a bar. They count only dapps outside the development realm.',
            'Added dApps opens freedom://dapps and Files storage opens freedom://files, each in a new tab; Safe storage opens nothing.',
          ],
        },
        {
          id: 'pane-cap',
          title: 'Total dApp storage',
          covers: ['pane.cap'],
          do: ['Open **Settings** in the pane and change **Total dApp storage** to 16 GB, then back to 8 GB.'],
          see: ['The choices are 4, 8, 16 and 32 GB.', 'The Files storage figure follows.'],
        },
        {
          id: 'pane-notes',
          title: 'The (i) notes and Dismissed messages',
          covers: ['pane.notes'],
          do: [
            'In **Settings**, press the (i) beside **Agent can read shared files**, then press it again.',
            'In **Developer settings**, press the (i) beside **Development realm**.',
            'Press **Restore** beside **Dismissed messages**.',
          ],
          see: [
            'Each (i) opens a blue note under its row and closes it again.',
            'Restore says “Restored” for a moment: every note you dismissed with its X, on any sheet, is back.',
          ],
        },
        {
          id: 'pane-sections',
          title: 'The five sections',
          covers: ['pane.sections'],
          do: [
            'Collapse **Summary**, open **Settings**, then reload the window (View menu, Reload) and open the pane again.',
          ],
          see: [
            'Summary, dApps, Session log, Settings and Developer settings, each with a header that folds it.',
            'At first Summary, dApps and Session log are open and the other two closed; after the reload they stay as you left them.',
            'The yellow **DEV** tag shows on the Developer settings header, folded or not.',
          ],
        },
        {
          id: 'pane-log',
          title: 'The session log',
          covers: ['pane.log'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'On Prompt lab, press **Write a shared text** twice and **Set a safe value** once.',
            'In the pane, pause the dapp from the banner and resume it, then turn the Agent’s read switch on and off in **Settings**.',
            'Click the purple row in **Session log**.',
          ],
          see: [
            'The section reads like a terminal. It starts with **new session** and the time of your first unlock, then one line per thing that happened, oldest first with the newest in view.',
            'Each line has two columns. The first is its time and who acted, both in the muted grey: **User**, **Agent** or **Browser** (a notice it raised, an idle lock). It has the same width on every line, so the second column lines up. No dApp is ever in it, and there is no type column.',
            'The second column is a coloured label, a colon, then what was done, starting with a capital, in the normal text colour: “14:40  User  Settings: Paused Prompt lab (DEV)”. The label says what kind of thing it is: **Session** (grey), **Settings** (beige), **Files** (the Files colour), **Safe** (the Safe colour), or a dApp’s name in purple on a dApp’s own line. Only the label is coloured, with “(DEV)” in yellow after a test dApp’s name (as text: there is no DEV chip in a log line) and “refused” or “failed” in red inside an opened line. No line says “change” or “agent” as a label, and none ends with “· you”.',
            'Each visit of a dapp is one line under its name, “User  ▸ Prompt lab (DEV): 3 calls, 14:02 to now” (or to the time it ended); it opens to the calls it made, indented under the second column. Its actor is whoever was using the dapp: **User** here, **Agent** for a visit on a tab Freedom Agent held. The two writes of the same file are one line with ×2; the safe line names no key.',
            'Pausing ends the visit and resuming starts another: “Settings: Paused Prompt lab (DEV)”, “Settings: Resumed Prompt lab (DEV)”, both by User. Each switch is a Settings line by User, “Settings: "Agent can read shared files" turned on” and “… turned off”: it is not the Agent’s line, since the Agent did nothing.',
            'When your identity is locked and unlocked the log says so: “User  Session: Identity locked” and “User  Session: Identity unlocked”. A lock by the idle timer is the browser’s and shows the idle limit that ran out: “Browser  Session: Identity locked (15 min idle)”.',
            '**› view previous session logs** is the first line once an earlier session exists (after a restart).',
          ],
        },
        {
          id: 'log-page',
          title: 'The log page',
          covers: ['log.page', 'log.sessions', 'log.filters', 'log.export'],
          open: [{ label: 'freedom://dapps/log', url: 'freedom://dapps/log' }],
          do: [
            'Look at the page as it opens, then make the window shorter and taller.',
            'Scroll the box to its top. Click an earlier session’s line (one exists after a restart), then click it again.',
            'Type a dApp’s name in the search, then part of its key, then a method name such as `files_write`; empty it.',
            'Open **Type** and pick each in turn; open **Who** and pick each in turn; pick one of each together; set both back to All.',
            'Press **Export** and choose where to save. Press **Clear all** and confirm.',
          ],
          see: [
            '“← All dApps”, **Activity Log**, “Kept 90 days”, then the toolbar and one terminal box that holds the whole log. The box is 560 px tall whatever the window’s height, and scrolls inside itself.',
            'The box opens at its bottom, on the latest session: its **new session** line with the date and time, then its lines, drawn as in the pane. It stays at the bottom as new lines arrive, unless you have scrolled up.',
            'Above it, oldest at the top, every earlier session is one line, “▸ session  27 Nov 2026 09:12 – 11:40” (its start, and its end time; the end’s date too when it is another day). A click opens it in place to its lines, and another closes it. The top of the box is the first session kept.',
            'The search has no button: the box filters as you type, and it reads the actor’s word too (“browser” finds the idle locks). **Type** lists All, Session, Settings, Files, Safe and dApp, each with its colour dot, and filters on the label: dApp is every line labelled with a dApp’s name. There is no Agent choice there: what the Agent did is under Files, and a tab it held under dApp. **Who** lists All, User, Agent and Browser and filters on the first column. The two work together and with the search. There is no Provider filter and no dApp filter: the search finds a dApp by its name or its key, and a line by its text.',
            'While a search or a filter is set, each session with a matching line is open with those lines only, and a session with none is not shown. Cleared, the box is as it opened: the latest session open, the others one line each, at the bottom. A removed dApp’s lines stay, its name followed by “(removed)”.',
            'Export writes a `.jsonl` file: one JSON object a line, each session’s line, then its visits and entries, oldest first. The log then has a Files line by User, “Files: Exported the log”.',
            'Clear all asks first, then leaves one Settings line by User, “Settings: Cleared the log”, under the current session. Neither Export nor Clear all asks for an unlock.',
          ],
        },
        {
          id: 'pane-list',
          title: 'The dApps list',
          covers: ['pane.list'],
          open: [{ label: 'Files check', dapp: 'files' }],
          do: ['Pause Prompt lab from its own tab, come back to Files check, then click a row in the **dApps** section.'],
          see: [
            'Every added dapp by name, with its icon; test dapps sit among the rest with a yellow **DEV** tag. There is no Development heading.',
            'Files check, open in a tab, has a purple dot over its icon; paused Prompt lab a yellow one; a dapp that is added, open nowhere and has nothing waiting has none.',
            'Hovering a row names the state. The row opens that dapp’s details page in a new tab.',
          ],
        },
        {
          id: 'indicator-narrow',
          title: 'A narrow window',
          covers: ['indicator.narrow'],
          open: [{ label: 'Files check', dapp: 'files' }],
          do: ['Make the window narrower than about 720 pixels, then wide again.'],
          see: ['The label shrinks to **d**, same colour, and comes back as **dApp**.'],
        },
        {
          id: 'pane-not-dapps',
          title: 'Sites that are not dapps',
          covers: ['indicator.hidden', 'indicator.grey', 'banner.not-dapp'],
          open: [
            { label: 'No manifest', dapp: 'nomanifest' },
            { label: 'Old manifest', dapp: 'legacy' },
            { label: 'freedom://settings', url: 'freedom://settings' },
          ],
          see: [
            'The two test sites are on a development address, so they have the **dApp** label, grey. freedom://settings has no label.',
            'On all three the banner is grey and is one row: “Not a dApp”. No key, no icon buttons.',
          ],
        },
      ],
    },
    {
      id: 'pages',
      title: '4. The launcher and the details page',
      steps: [
        {
          id: 'launcher',
          title: 'The launcher',
          covers: ['launcher.tiles', 'launcher.search', 'launcher.dots'],
          open: [{ label: 'freedom://dapps', url: 'freedom://dapps' }],
          do: [
            'Type part of a name, then part of a key, in **Search dApps…**; empty it.',
            'Press **Log**, come back with “← All dApps”, press **Files**.',
          ],
          see: [
            'The number of dApps under the title. One tile per dApp, four across on a wide window: a large icon on the left, then its name, its key and its version, a line each; the Prompt lab has a letter for an icon.',
            'A dApp open in a tab has a purple dot on its icon; one open in no tab has none. No badge and no provider icons on a tile.',
            'Test dApps carry a yellow **DEV** tag beside the version and come after the Swarm and IPFS ones, with no heading.',
            'The search narrows the tiles; with none left it says “No dApp matches”.',
            '**Log** opens the session log in this tab; **Files** opens freedom://files in a new one.',
            'A tile opens the details page and does nothing else.',
          ],
        },
        {
          id: 'details-dapp',
          title: 'The About tile',
          covers: ['details.title', 'details.dapp', 'details.links', 'details.settings'],
          open: [
            { label: 'Details of Changing dapp', details: 'changing' },
            { label: 'Details of Signed check', details: 'signed' },
          ],
          do: [
            'Press the copy button beside the key and paste somewhere.',
            'Press **Launch**.',
            'Click the homepage, the source and the author’s address.',
          ],
          see: [
            'One screen, no tabs and no title band: “← All dApps”, then two columns.',
            'Left, a column of tiles, each headed by a tag. **About** is always first and names the dApp: a large icon with its state dot on the left, as tall as the four rows beside it: the name (cut with … when long, whole on hover), the key in monospace with a copy button, a line of tags (the version, **v1.0.0**, a green **signed** or a red **unsigned**, and **DEV**), and **Pause** and **Launch** side by side at equal width; then Description as the dApp’s own words, and where known Build and Signed by with copy buttons, Homepage ↗, Source ↗, and Author as one value (the author’s name, a link when the manifest gives a URL). No Remove there.',
            'After About, a tile for each provider the dApp holds something under, and **Wallet** last while one is connected.',
            'Right: **Permissions**, **Activity log** and **Settings**, each under a small grey heading. Settings has three rows: **Allow Freedom Agent control**, **Export this dApp’s data** and **Remove this dApp**.',
            'Links are cut short on the page, show whole on hover, and open a new tab only when clicked. The `rad:` source opens Freedom’s repository page.',
          ],
        },
        {
          id: 'details-rows',
          title: 'Permissions',
          covers: ['details.rows'],
          open: [
            { label: 'Details of Prompt lab', details: 'prompts' },
            { label: 'Prompt lab', dapp: 'prompts' },
          ],
          do: [
            'Press the (i) on “Store files on this device”.',
            'Switch “Store files on this device” off and write from the Prompt lab; switch it on again and write.',
            'Tick and untick **Auto-approve** on a Swarm row. Switch that row off and look at its checkbox.',
          ],
          see: [
            'One row per permission the dApp holds: the provider’s tag, the permission in words (with an (i) where it has more to say, opening a blue note under the row), and a switch. Every Swarm and Radicle row has a muted **Auto-approve** checkbox just left of its switch; the Safe and Files rows have none.',
            'Off: the row stays, muted, the grant is gone and the write fails with `4100 unauthorized`. On: it is granted again at once, with no sheet, and the write works.',
            'A row switched off has its Auto-approve unticked, dimmed and inert; switched on again it starts unticked.',
            'A permission the manifest declares and you never granted is not listed.',
          ],
        },
        {
          id: 'details-unknown',
          title: 'A provider this browser lacks',
          covers: ['details.unknown-provider'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          see: [
            'The Prompt lab’s manifest names a `camera` provider. The page has no tile and no Permissions row for it: nothing is held under it. (The consent sheet is where it shows, tagged Other.)',
          ],
        },
        {
          id: 'details-pause',
          title: 'Pause, for the whole dApp',
          covers: ['details.pause', 'launcher.dots'],
          open: [
            { label: 'Details of Files check', details: 'files' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
          ],
          do: ['Press **Pause** in the About tile, look at the launcher, press **Resume**.'],
          see: [
            'The button reads **Resume**; the dot on the icon, in the About tile and on the launcher’s tile, is yellow and says “Paused” on hover; the **dApp** label on the dApp’s tab is yellow.',
            'Resumed, the dot is purple again while the dApp is open in a tab.',
          ],
        },
        {
          id: 'details-greyed',
          title: 'A provider with nothing switched on',
          covers: ['details.greyed'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          do: [
            'Set a safe value from the Prompt lab first. Switch “Store private data for this dApp” off, look at the **Safe** tile, press **copy** on a key, then switch it on again.',
            'Switch one of the two Files rows off, then the other.',
          ],
          see: [
            'With its one permission off the **Safe** tile stays (it holds data) and is greyed: its tag, its figure and its lines are muted. **Export**, **copy**, **delete** and **delete all** still work. Switched on again it is as before.',
            '**Files** greys only once both of its rows are off, and its usage bar turns grey with it. **About** and **Wallet** are never greyed.',
          ],
        },
        {
          id: 'details-activity',
          title: 'Activity',
          covers: ['details.activity'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          do: [
            'Write a file and set a safe value from the Prompt lab, look, click a visit’s line, then press **History ↗**.',
          ],
          see: [
            'The latest visits, newest first, in a terminal box as the session log draws them: the time, who was using the dApp (**User**, or **Agent** for a visit on a tab Freedom Agent held), then “▸ Visit: 3 calls, today, 14:02 to now”. Every line here is this dApp’s, so the purple label is the word “Visit” where the session log has its name. The latest is open; a line opens to its calls.',
            'File writes name the file, its mark and size. Safe writes never name a key. Each call says how it was answered where that was not simply its grant: auto-approved, you approved, refused.',
            'There is no filter and no Clear here: **History ↗** opens freedom://dapps/log in a new tab, where the whole history is.',
          ],
        },
        {
          id: 'details-not-found',
          title: 'A dapp that is not there',
          covers: ['details.not-found'],
          open: [{ label: 'freedom://dapps/nothing.eth', url: 'freedom://dapps/nothing.eth' }],
          see: ['“No such dApp”, and the way back to all dApps.'],
        },
      ],
    },
    {
      id: 'safe',
      title: '5. Safe',
      steps: [
        {
          id: 'safe-section',
          title: 'The Safe tile',
          covers: ['details.safe'],
          open: [
            { label: 'Safe check', dapp: 'safe' },
            { label: 'Details of Safe check', details: 'safe' },
          ],
          do: [
            'Add Safe check and press **Run**.',
            'In its console or from the Prompt lab set a few values, then open the details page of each.',
          ],
          see: [
            'A **Safe** tile: the bytes used and the number of keys, with **Export** on the right.',
            'Under them a terminal box, as the Activity log’s: one line per key in columns (name, kind, size, its date on the name’s hover), each a bullet, ending `[copy | delete]` at the box’s right edge, both words underlined. A red **Delete** button beside **Export** deletes all; it asks first. No fold, and no value anywhere on the page.',
            'No Safe entry in freedom://files.',
          ],
        },
        {
          id: 'safe-export',
          title: 'Export and delete',
          covers: ['details.safe'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Details of Prompt lab', details: 'prompts' },
          ],
          do: [
            'Press **Set a value** and **Set bytes** on the page.',
            '**Export** in the Safe tile to a folder of yours, open it.',
            'Press **copy** on the JSON key’s line and paste somewhere; do the same for the bytes key.',
            'Press **delete** on one key’s line, then **delete all**.',
          ],
          see: [
            'The folder holds one file per key and an `index.json`.',
            'copy reads “copied” for a second. What is pasted is the value: compact JSON for a JSON value (a JSON string as its bare text), base64 for bytes. Nothing of the value appears on the page. Each copy is a line by User with the **Safe** label in the session log, “Safe: Value copied from Prompt lab\'s safe (DEV) (41 B)”, with its size and never the key’s name. The Safe is named by its dApp in the possessive, and “(DEV)” comes after the word “safe”.',
            'delete removes that key at once; delete all asks first.',
          ],
        },
      ],
    },
    {
      id: 'files',
      title: '6. Files',
      steps: [
        {
          id: 'files-list',
          title: 'The list',
          covers: ['explorer.list', 'explorer.icons', 'explorer.author', 'explorer.dev'],
          open: [
            { label: 'Files check', dapp: 'files' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Press **Seed sample files** on Files check.',
            'Click each column heading three times. Type in **Search files…**. Open **Filter** and pick an author, then a location, then the same location again, then All.',
            'Rest the pointer on a “dApp” in the Author column, then reach it with the Tab key, then click it.',
          ],
          see: [
            'One table across the page: an icon, Name, Author, Location, Added, Size and a “⋯” button, for every file, private ones included, newest first. There is no tick box, no “n selected” and no Visibility column.',
            'A file in the development pool has a yellow **DEV** tag right after its name, on the same line, whoever added it (a test dApp, you or Freedom Agent); a file in the main pool has none. A name too long for the column is cut short with … before the tag, which stays in view.',
            'The first column is an icon for what the file is, as a file manager has, each family in its own muted tint: a picture, a film, a note for audio, a PDF, a box for an archive, `</>` for code and JSON, a lined sheet for text and Markdown, a grid for a spreadsheet or CSV, a blank sheet for anything else. The tints hold in the light theme and the dark one.',
            'Author is an icon and one word, the icons all one size so the words line up down the column. A dApp’s file has the dApp’s own small icon and the word “dApp”: not its name, and no **DEV** tag in this column (the tag is after the file’s name). Its tooltip is the dApp’s name, with “(DEV)” for a test dApp. On hover and on keyboard focus a small ↗ appears after the word; icon, word and arrow are one link, which opens that dApp’s details page in a new tab.',
            'Location is icons, with no word: a blue padlock on a private file, the Swarm icon (in Swarm’s colour) on a file published to Swarm, the Radicle icon on one published to Radicle; a shared file that is only on this device has none. Each icon names itself on hover (“Private”, “On Swarm”).',
            'The toolbar has one dropdown, **Filter**, where Author and Location stood. Its menu: **All**; under a small grey **AUTHOR** heading, each author with a file here (“You”, “Freedom Agent”, each dApp by name); under a **LOCATION** heading, **Files (private)** (the blue padlock), **Swarm**, **Radicle** (each with the column’s own icon) and **Files (shared)** (the Files icon: shared and published nowhere). The headings cannot be clicked. A private file that is on Swarm is listed under both Files (private) and Swarm.',
            'One author and one location can be on together, each with a check; the button then reads both (“Filter Files check · Files (private)”), one alone reads that one, and none reads “Filter All”. Picking another item of a group takes the first one’s place; picking the checked item again clears that group; **All** clears both. The menu closes on every pick.',
            'Sorting by the Location heading puts private files first, then published ones, then the ones on this device only.',
            'Under the title, the pool’s usage (“n files · used of 8 GB”) and beside it, after a **DEV** tag, the development pool’s: the two figures on one line, neither lower than the other, the tag centred on its figures. Files of test dApps are in the same table.',
            'A heading sorts by its column and shows an arrow; clicking it again turns the order, and a third click takes the arrow away and puts the list back in its own order (folders first, then files, newest first). A click on another heading starts that one going up. The search matches a file’s name and its author. No inspector, no Storage and no Freedom Agent section on the page.',
          ],
        },
        {
          id: 'files-inspector',
          title: 'A file’s facts and its location',
          covers: ['explorer.inspector', 'explorer.location'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Press **Write a picture** and **Record a publication** on the Prompt lab.',
            'Rest the pointer on `picture.png` in the explorer.',
          ],
          see: [
            'Its Location cell has the Swarm icon, whose tooltip reads “On Swarm · dApp-reported”.',
            'The name’s tooltip has the file’s type, its CID, its dates and the Swarm reference, marked dApp-reported.',
          ],
        },
        {
          id: 'files-mark',
          title: 'The toolbar, and a row’s menu: mark private and mark shared',
          covers: ['explorer.toolbar', 'explorer.mark'],
          open: [
            { label: 'Files check', dapp: 'files' },
            { label: 'Shared reader', dapp: 'reader' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Add the Shared reader, press **Watch for changes** and **List**.',
            'In the explorer click a row, away from its name’s link, icon and “⋯”.',
            'Press the “⋯” at the end of a shared file of Files check and choose **Mark `private`**; list again; open its menu again and choose **Mark `shared`**.',
            'Open the menu of a file you added yourself.',
            'Open a menu and press Escape; open one and click elsewhere on the page; open one on the last row of a long list.',
          ],
          see: [
            'Nothing is selected by a click on a row. The toolbar’s buttons are **Add** and **Export**, always: no count, no Delete and no divider there, and no Make private or Make shared buttons.',
            'A file’s menu has four lines: **Mark `private`** on a shared file or **Mark `shared`** on a private one (the mark set as code, monospace on a faint ground), **Publish to Swarm**, **Copy** and, after a rule, **Delete** in red.',
            'The reader sees shared files only, with the author’s key.',
            'A file marked private gets the blue padlock and disappears for the reader, with a `deleted` event; shared again it returns and the padlock goes.',
            'Files you or Freedom Agent added are always shared: their Mark line is dimmed and says so on hover.',
            'The menu looks and closes like the page’s dropdowns (Escape, a click elsewhere, one open at a time), and is drawn whole: above its button when there is no room beneath.',
          ],
        },
        {
          id: 'files-publish',
          title: 'Publish a file to Swarm from its row',
          needs: 'swarm',
          covers: ['explorer.publish'],
          open: [
            { label: 'Files check', dapp: 'files' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Open the menu of a private file and choose **Publish to Swarm**. On the page that opens press **Cancel**.',
            'Choose **Publish to Swarm** on it again and press **Publish**. Come back to the explorer.',
          ],
          see: [
            '`freedom://publish` opens in a new tab (or its open tab comes forward) with the file already chosen: its name and size where the text box would be, and **Publish** and **Cancel**. Nothing has been uploaded: Recent Publishes has no new line.',
            '**Cancel** returns to the three action cards, and the file is not published.',
            '**Publish** runs the page’s usual check (it offers the publish setup when the node cannot publish), then shows the progress and the `bzz://` result as for a picked file; Recent Publishes has the file by its name.',
            'Back in the explorer the file has the Swarm icon in its Location cell (beside the padlock for a private file), its name’s tooltip has the reference “verified by Freedom”, and the **Filter** lists it under **Swarm**, in its Location group. The session log has a Files line by User, “Files: Published <name> to Swarm” (with “from” and the dApp’s name after the file’s when a dApp is its author).',
          ],
        },
        {
          id: 'files-copy',
          title: 'Copy a file to the clipboard',
          covers: ['explorer.copy'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          do: [
            'Open a file’s menu and choose **Copy**. Paste in a Finder (or file manager) window, then into a text editor.',
            'Copy another file and paste again.',
          ],
          see: [
            'The row’s “⋯” turns into a green check for a moment.',
            'The file manager pastes the file itself, under its own name and with its content, a private file decrypted. A text editor gets no file content as text.',
            'The second paste is the second file. The session log has a Files line by User, “Files: Copied <name>” with the file’s mark and size.',
          ],
        },
        {
          id: 'files-export',
          title: 'Export and delete',
          covers: ['explorer.export', 'explorer.delete'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          do: [
            'Press **Export** and pick “All n files”. Type in the search, press **Export** again and pick “The n files shown”.',
            'Open a shared file’s menu and choose **Delete**; cancel. Choose it again and confirm. Delete a private file the same way.',
          ],
          see: [
            'Export asks which: all the files, or the ones shown when a filter or the search is on.',
            'The export folder has the files and an `index.json` naming author, mark, type and CID.',
            'Delete asks first, naming the file; for a shared one the confirm says dapps reading it will see it go. Cancelled, the file stays; confirmed, its row goes and the usage line drops.',
          ],
        },
        {
          id: 'files-add',
          title: 'Add files',
          covers: ['explorer.add'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          do: ['Press **Add** and pick a text file and a picture of yours.'],
          see: [
            '**Add** and **Export** are plain toolbar buttons, drawn alike.',
            'They are listed with a person icon and the word “User” under Author (plain: no link, no arrow), shared, each with the icon of its type, and count in the pool’s usage line.',
          ],
        },
        {
          id: 'files-storage',
          title: 'Storage figures',
          covers: ['explorer.storage', 'details.files'],
          open: [
            { label: 'freedom://files', url: 'freedom://files' },
            { label: 'Details of Files check', details: 'files' },
          ],
          do: [
            'On the details page look at the **Files** tile, follow its “n files ↗”, come back and press the up arrow beside the allowance until it stops, then the down arrow until it stops.',
          ],
          see: [
            'The explorer’s line under the title has the pool’s use of the cap; the cap is set in the dApps pane.',
            'The tile shows what the dApp uses of its allowance, as “425 KB of 1 GB”, a meter, and the number of files (a link into the explorer, filtered to this dApp). No split into shared and private and no Allowance row.',
            'The allowance figure sits in a small field with two stacked arrows: up goes 1, 2, 4, 8 GB (never above Total dApp storage), down comes back; an arrow is dimmed at the end of the range; the field’s tooltip names the total and says lowering deletes nothing.',
            'The meter shows a blue sliver for any usage at all, however small, and is the same before and after an unlock; the pane’s **Files storage** meter does too.',
          ],
        },
      ],
    },
    {
      id: 'storage',
      title: '7. The storage prompt',
      intro: 'The actions set Prompt lab’s allowance to 1 KB, so a small write is already over it.',
      steps: [
        {
          id: 'storage-prompt',
          title: 'A write over the allowance',
          covers: ['prompt.storage'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          act: [
            {
              label: 'Allowance to 1 KB',
              action: 'allowance',
              args: { label: 'prompts', bytes: 1024 },
            },
          ],
          do: [
            'Press the action, then **Write over the allowance**.',
            'Press the (i) beside “Storage allowance”. Drag the slider to its left end and back to 1 GB, then press **Allow**.',
          ],
          see: [
            'The prompt is titled “More storage”: a table with Provider (the Files tag), Action “Increase storage”.',
            'The slider starts from the current allowance (1 KB, “current”) and stops at 1, 2, 4 and 8 GB (“max”); it rests on 1 GB and says what the write needs. The (i) names the total and where to raise it.',
            'On “current” **Allow** is greyed. **Reject** and **Allow** are the two buttons.',
            'The write goes through and the details page shows 1 GB.',
          ],
        },
        {
          id: 'storage-not-now',
          title: 'Reject',
          covers: ['prompt.storage'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          act: [
            {
              label: 'Allowance to 1 KB',
              action: 'allowance',
              args: { label: 'prompts', bytes: 1024 },
            },
          ],
          do: [
            'Press the action, write, press **Reject**, write again.',
            'Reload, write, and close the sidebar with the prompt on it.',
          ],
          see: [
            '`4300 dapp_quota` both times; the second write asks nothing.',
            'Closing the sidebar counts as Reject.',
          ],
        },
        {
          id: 'storage-background',
          title: 'From a background tab',
          covers: ['prompt.storage'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Another tab', dapp: 'nomanifest' },
          ],
          act: [
            {
              label: 'Allowance to 1 KB',
              action: 'allowance',
              args: { label: 'prompts', bytes: 1024 },
            },
          ],
          do: ['Reload, press **Write over it in 5 s**, switch away, wait, come back. Allow 1 GB.'],
          see: ['The prompt waits for the tab.'],
        },
      ],
    },
    {
      id: 'identity',
      title: '8. Locked and sealed',
      steps: [
        {
          id: 'locked-pane',
          title: 'Locked, in the pane',
          covers: ['pane.locked'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: [
            'Press the action and look at the pane.',
            'Open **Settings** and turn an Agent switch on; unlock when asked.',
          ],
          see: [
            'Nothing closes: the banner still says “Connected”, the three figures and the list are there, and the Summary has no lock line.',
            'Turning the switch on asks for the unlock, as every widening control does.',
            'The page’s log shows `identityChanged`.',
          ],
        },
        {
          id: 'locked-call',
          title: 'A safe call while locked',
          covers: ['prompt.unlock'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: [
            'Set a value, then press the action, then **Read the value**. Dismiss the prompt.',
            'Press **Read the value** again.',
            'Reload, read again and unlock.',
          ],
          see: [
            'The prompt is titled “Unlock”: the dApp’s icon, “Unlock your identity”, “for dev:prompts:…”, Touch ID where this computer has it, the password, **Cancel** and **Unlock**.',
            'Dismissed: `4100 locked`, and the next call fails at once.',
            'Unlocked: the call completes.',
            'Writing a file while locked asks nothing.',
          ],
        },
        {
          id: 'locked-background',
          title: 'A safe call from a background tab',
          covers: ['prompt.unlock-background'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Another tab', dapp: 'files' },
          ],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: [
            'Press the action, press **Read in 5 s**, switch away, wait, then unlock from the pane.',
            'Do it again, but come back instead of unlocking.',
          ],
          see: [
            'Unlocked elsewhere: the read completes by itself.',
            'Coming back shows the unlock prompt.',
          ],
        },
        {
          id: 'locked-details',
          title: 'The details page while locked',
          covers: ['details.safe-locked'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: ['Press the action and look. Press **Unlock** in the Safe tile.'],
          see: [
            'Safe: usage and **Unlock** in place of Export, with no delete-all button; the terminal box names no key and has no copy, only “Unlock to view your Safe.” Files (its meter included) and the Activity log are unaffected.',
          ],
        },
        {
          id: 'locked-widening',
          title: 'What asks for the unlock and what does not',
          covers: ['prompt.unlock'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Details of Prompt lab', details: 'prompts' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: [
            'Lock before each: Auto-approve on; a permission’s switch on; **Allow Freedom Agent control** on; **Resume** after a pause; an Agent switch on; a higher allowance; a higher cap; **Mark `shared`** in a private file’s menu; **Add** on a sheet with a new row.',
            'While locked: Auto-approve off, a permission’s switch off, Allow Freedom Agent control off, pause, mark private, delete, Remove this dApp.',
          ],
          see: [
            'Each of the first list shows the unlock prompt, and dismissing it changes nothing.',
            'Nothing in the second list asks.',
          ],
        },
        {
          id: 'sealed',
          title: 'Sealed, after a restart',
          covers: ['pane.sealed', 'explorer.sealed', 'prompt.unlock'],
          open: [
            { label: 'freedom://files', url: 'freedom://files' },
            { label: 'Details of Prompt lab', details: 'prompts' },
            { label: 'Prompt lab', dapp: 'prompts' },
          ],
          act: [{ label: 'Restart Freedom', action: 'restart' }],
          do: [
            'Press the action; Freedom closes and opens on this guide.',
            'Open the three pages. On Prompt lab, press **Write a shared text**, dismiss the unlock once, then press it again and unlock.',
          ],
          see: [
            'Before the unlock: the **dApp** label is orange (“Locked”), and the pane shows the unlock screen and nothing else: a padlock, **Locked**, “Unlock your identity to use dApps” and **Unlock**; no banner, no list, no settings.',
            'Files and the details page show the same screen, centred and with no page title, and nothing else: no figures.',
            'The unlock prompt shows over the pane’s unlock screen; dismissed, the write fails with `4100 locked` and the unlock screen is still there.',
            'Unlocked, the write completes, the label turns purple, every surface opens, and the session log starts with **new session**.',
          ],
        },
      ],
    },
    {
      id: 'updates',
      title: '9. Updates and signing keys',
      steps: [
        {
          id: 'update-plain',
          title: 'An ordinary update',
          covers: [
            'notice.update',
            'notice.signing',
            'notice.references',
            'banner.update',
            'indicator.orange',
            'launcher.dots',
            'details.pending',
          ],
          open: [
            { label: 'Changing dapp', dapp: 'changing' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
            { label: 'Details of Changing dapp', details: 'changing' },
          ],
          act: [
            {
              label: 'Serve version 1.1.0',
              action: 'variant',
              args: { label: 'changing', name: 'v1.1' },
            },
          ],
          do: [
            'Press the action, reload Changing dapp, press **Read them back**.',
            'Look at the tile and the details page, then **Review** in the banner, then **OK**.',
          ],
          see: [
            'Grey **dApp** label with a dot, “Update pending”, calls fail with `4100 update_pending`.',
            'The tile says “update pending”; the details page names both versions.',
            'The notice is titled “Update”, “was updated” under the name: a table with Version (old → new), Signing (“Not signed”) and Build, then the warning “This dApp is not signed by its author.”, the blue note, **Decline** and **OK**.',
            'After **OK** the data reads back.',
          ],
        },
        {
          id: 'update-tab',
          title: 'A notice and its tab',
          covers: ['notice.tab'],
          open: [
            { label: 'Changing dapp', dapp: 'changing' },
            { label: 'Another tab', dapp: 'nomanifest' },
          ],
          act: [
            {
              label: 'Serve version 2.0.0',
              action: 'variant',
              args: { label: 'changing', name: 'v2' },
            },
          ],
          do: [
            'Press the action, reload Changing dapp, **Review**.',
            'Switch to another tab and back, with the notice open.',
          ],
          see: [
            'The notice hides with its tab and comes back with it.',
            'Leave it unanswered for the next step.',
          ],
        },
        {
          id: 'update-more',
          title: 'An update that asks for more',
          covers: ['notice.update-rows'],
          open: [{ label: 'Changing dapp', dapp: 'changing' }],
          act: [
            {
              label: 'Serve version 2.0.0',
              action: 'variant',
              args: { label: 'changing', name: 'v2' },
            },
          ],
          do: ['Reload, **Review**, press **Decline**. Review again, switch one new row off, **OK**.'],
          see: [
            'The last row of the facts, “Release notes:”: under the label, this build’s release note, the author’s own words in italics behind a bar, on two lines as written; at the bottom of the row the link “More from the author”, with an arrow, which names the note’s address in its tooltip and opens it in a tab on a click. Version 1.1.0 has no note and shows no such row.',
            '“Requested permissions”: what the new build asks for, tagged, on, with its reason. “Relinquished permissions”: what it gave up, struck through, with no toggle.',
            'After **OK** the row left on is held and the one switched off is not; the details page’s About tile shows the note as “Release note”, and the log’s “Approved the … update” line keeps it.',
            'After Decline the notice can be reviewed again and calls still fail.',
          ],
        },
        {
          id: 'update-newer',
          title: 'An update for a newer Freedom',
          covers: ['launcher.dots', 'details.dapp', 'banner.needs-newer'],
          open: [
            { label: 'Changing dapp', dapp: 'changing' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
            { label: 'Details of Changing dapp', details: 'changing' },
          ],
          act: [
            {
              label: 'Serve the manifest for a newer host',
              action: 'variant',
              args: { label: 'changing', name: 'needs-newer' },
            },
          ],
          do: ['Reload, **Review**, **OK**.'],
          see: [
            'The notice carries the tag, the tile a red dot, the details page’s About tile “Needs spec 9 or newer” with a mark.',
            'Once approved the banner and the label are red: “Update Freedom”, “Requires Freedom BrowserSpec v9.”.',
          ],
        },
        {
          id: 'update-missing',
          title: 'The manifest goes missing',
          covers: ['notice.missing', 'banner.error-reading', 'indicator.red', 'launcher.dots', 'details.pending'],
          open: [
            { label: 'Changing dapp', dapp: 'changing' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
          ],
          act: [
            {
              label: 'Serve no manifest',
              action: 'variant',
              args: { label: 'changing', name: 'missing' },
            },
          ],
          do: [
            'Reload, look at the banner, click the **dApp** label.',
            'Press **Settings ↗**, come back to the tab, click the label again and press **OK**.',
          ],
          see: [
            'The banner and the label are red: “Error reading this dApp”, with no other line and no arrow button; its three icon buttons still work.',
            'The label opens the notice, titled “Update failed”, “has an update that can’t be read…” under the name: a red box “This dApp was updated, but the new build has no manifest. The dApp is blocked until its author publishes a valid build.”, then Action “Update dApp (failed)”, Version “→ unknown”, Build, Permissions “Paused” and Auto-approve “Revoked”.',
            '**Settings ↗** opens the dApp’s details page in a new tab, which says above Permissions that the current build has no valid manifest; **OK** closes the notice. The tile’s dot is red, “Error reading this dApp”.',
            'Calls fail with `4100 no_manifest`.',
          ],
        },
        {
          id: 'update-invalid',
          title: 'The manifest is invalid',
          covers: ['notice.invalid', 'banner.error-reading', 'launcher.dots'],
          open: [
            { label: 'Changing dapp', dapp: 'changing' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
          ],
          act: [
            {
              label: 'Serve an invalid manifest',
              action: 'variant',
              args: { label: 'changing', name: 'invalid' },
            },
            {
              label: 'Back to its own manifest',
              action: 'variant',
              args: { label: 'changing', name: 'base' },
            },
          ],
          do: [
            'Reload, click the **dApp** label. Then press the second action, reload and look at what is asked.',
          ],
          see: [
            'The banner is red and says “Error reading this dApp”, as for a missing manifest.',
            'The same notice, saying “an invalid manifest”, with the reasons under “Validation errors”.',
            'With a valid manifest again the dapp comes back through an update notice.',
          ],
        },
        {
          id: 'update-signed',
          title: 'An update signed by the same key',
          covers: ['notice.signing'],
          open: [{ label: 'Signed check', dapp: 'signed' }],
          act: [
            {
              label: 'Same key, 1.1.0',
              action: 'variant',
              args: { label: 'signed', name: 'update' },
            },
          ],
          do: ['Reload, **Review**, **OK**.'],
          see: [
            'Signing reads “Same key” with a green check, the header tag is **signed**, and there is no warning box.',
          ],
        },
        {
          id: 'update-rotated',
          title: 'A rotated key',
          covers: ['notice.signing'],
          open: [{ label: 'Signed check', dapp: 'signed' }],
          act: [
            {
              label: 'New key, endorsed by the old',
              action: 'variant',
              args: { label: 'signed', name: 'rotated' },
            },
          ],
          do: ['Reload, **Review**, **OK**.'],
          see: [
            'An ordinary notice whose Signing row reads “New key, signed” with a green check; the tag says “signed”.',
          ],
        },
        {
          id: 'key-change',
          title: 'Another key',
          covers: ['notice.key-change', 'banner.key-change', 'indicator.red', 'launcher.dots', 'prompt.remove'],
          open: [
            { label: 'Signed check', dapp: 'signed' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
          ],
          act: [
            {
              label: 'New key, not endorsed',
              action: 'variant',
              args: { label: 'signed', name: 'new-key' },
            },
          ],
          do: [
            'Reload, look at the banner and the tile, **Review**, press **Remove…**, then **Cancel** on the sheet that follows.',
            'Review again and press **Re-add…**, then **Add**.',
          ],
          see: [
            '“Signing key changed”, “is signed by a new key…” under the name; Action “Update dApp” and Signing “New key, un-signed” with a red cross; a red box: “This dApp’s latest build is signed by a different key. This new build will have no access to the previous build’s data.”',
            'No row “Release notes:”: this build carries a release note, and the warning does not show it, since Freedom cannot say whose words they are.',
            '“Revoked permissions”: every grant it held, struck through.',
            '**Remove…** opens the Remove dApp sheet in the pane; Cancel leaves the warning waiting.',
            'Re-add shows the sheet from scratch.',
          ],
        },
        {
          id: 'previous-build',
          title: 'What the previous build left',
          covers: ['details.previous-build', 'explorer.previous-build'],
          open: [
            { label: 'Signed check', dapp: 'signed' },
            { label: 'Details of Signed check', details: 'signed' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Press **Read them back** on the page.',
            'Export and delete the previous build’s safe on the details page, and its private file in the explorer.',
          ],
          see: [
            'The new build cannot read the old safe or the private file.',
            'A “Previous build” row with **Export** and **Delete** only, in the Safe tile and, under its own heading beneath the table, in the explorer.',
            'The shared file is still in the explorer, now with the person icon and “User” under Author.',
          ],
        },
        {
          id: 'key-unsigned',
          title: 'From signed to unsigned',
          covers: ['notice.key-change', 'prompt.consent-unsigned'],
          open: [{ label: 'Signed check', dapp: 'signed' }],
          act: [
            {
              label: 'Serve it unsigned',
              action: 'variant',
              args: { label: 'signed', name: 'unsigned' },
            },
            {
              label: 'Back to its own manifest',
              action: 'variant',
              args: { label: 'signed', name: 'base' },
            },
          ],
          do: ['Reload, **Review**, look. Press **Re-add…** if you want to go on with it.'],
          see: [
            'The same warning as for another key, again with no row “Release notes:” though the build carries a note; once re-added, the sheet carries the **unsigned** tag and the warning box.',
            'The second action changes nothing while the warning waits: it stays until it is answered.',
          ],
        },
        {
          id: 'update-ipns',
          title: 'An update through an IPNS name',
          needs: 'ipfs',
          covers: ['notice.references'],
          open: [{ label: 'IPFS check by name', ipfs: 'name' }],
          act: [
            { label: 'Point the name at 1.0.1', action: 'ipns-publish', args: { which: 'bumped' } },
            { label: 'Point it back at 1.0.0', action: 'ipns-publish', args: { which: 'base' } },
          ],
          do: [
            'With the dapp added, press the first action. Freedom may keep a name it has looked up for five minutes; if a reload shows nothing, come back after that. Reload, **Review**.',
          ],
          see: [
            'The Build row shows the new build’s reference, shortened, with a copy button; its (i) opens “Was `ipfs:…`”, the previous one, with its own copy button.',
          ],
        },
      ],
    },
    {
      id: 'swarm',
      title: '10. Swarm',
      intro: 'The Swarm node is a local one with free postage; nothing is published anywhere.',
      steps: [
        {
          id: 'swarm-prompts',
          title: 'A prompt per call',
          needs: 'swarm',
          covers: ['prompt.per-call', 'prompt.per-call-swarm'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Details of Prompt lab', details: 'prompts' },
          ],
          do: [
            'Give it the four Swarm rows through **Request everything**, with Auto-approve unticked on the details page.',
            'Press **Publish**, **Create a feed**, **Write to the feed**, **Sign a chunk**, **Send a message**. Reject one of them. Press the (i) of the publish prompt’s Action.',
          ],
          see: [
            'Each prompt is drawn in the dApps pane with the dApp’s header (“wants to publish”, …) and one table: Provider (the Swarm tag), Action (“Publish a file”, “Create a Feed”, “Write a Feed entry”, “Sign a chunk”, “Broadcast a message”), then what is sent (name, type, size, feed, topic), then **Auto-approve**, off.',
            '**Reject** and **Allow**, nothing more specific. The publish Action’s (i): “Uploads data to the Swarm network through your node. Spends your Swarm postage.”',
            'A rejected one fails with 4001.',
          ],
        },
        {
          id: 'swarm-always',
          title: 'Auto-approve',
          needs: 'swarm',
          covers: ['prompt.per-call-auto', 'details.rows'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Details of Prompt lab', details: 'prompts' },
          ],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: [
            'Press **Publish**, switch **Auto-approve** on in the prompt, press its (i), then **Allow**. Publish again.',
            'On the details page tick **Auto-approve** on “Create and update Feeds” too, and write to the feed.',
            'Lock and write to the feed.',
          ],
          see: [
            'The (i) reads “Allows this dApp to upload to the Swarm network without asking each time. Turn it off in this dApp’s settings.”',
            'The second publish asks nothing; the details page shows Auto-approve ticked on “Publish from your node”, and the session log has a Settings line by User, “Settings: Auto-approve turned on for …” with the permission and the dApp.',
            'No prompt for the feed either, and the activity log says “auto-approved”.',
            'Locked: the unlock prompt only.',
          ],
        },
        {
          id: 'swarm-details',
          title: 'The Swarm tile and a verified publication',
          needs: 'swarm',
          covers: ['details.swarm', 'explorer.location', 'explorer.inspector'],
          open: [
            { label: 'Swarm check', dapp: 'swarm' },
            { label: 'Details of Swarm check', details: 'swarm' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'On Swarm check press **Request capabilities**, **Add**, then **Run**, approving each prompt.',
          ],
          see: [
            'The tile has three rows: **Published** (the number of its files with a Swarm record, a link into freedom://files), **Postage used** (the bytes it published) and **Feed identity** with a copy button (“-” before the dApp has one).',
            'Under them a terminal box, with no fold, listing only what is on Swarm: a bullet per feed that points at something (its name, the word “feed”, then `[copy | view]`: copy puts its address on the clipboard, view opens what it points at now), then a bullet per completed publish (the shortened reference, whole on hover, its size in grey, then `[copy | view]`). A feed with nothing in it yet and a publish that failed are not listed; a failure is in the activity log. The **Published** figure opens `freedom://publish`.',
            'The published file has the Swarm icon in its Location cell (“On Swarm” on hover), and its name’s tooltip says “verified by Freedom”.',
          ],
        },
        {
          id: 'swarm-manage',
          title: 'The wallet’s Swarm row',
          needs: 'swarm',
          covers: ['shipped.swarm-manage'],
          open: [{ label: 'Swarm check', dapp: 'swarm' }],
          do: [
            'On the Wallet tab click the row “Publishing via Swarm”, then **Open dApp details**.',
          ],
          see: ['“Managed in dApps” with the dapp’s name in place of the switches.'],
        },
        {
          id: 'swarm-reconnect',
          title: 'Connecting again',
          needs: 'swarm',
          covers: ['prompt.consent-change'],
          open: [
            { label: 'Swarm check', dapp: 'swarm' },
            { label: 'Details of Swarm check', details: 'swarm' },
          ],
          do: ['Switch the four Swarm rows off on the details page, press **swarm_requestAccess** on the page.'],
          see: ['The Dapps sheet with the Swarm rows, never the wallet’s connect prompt.'],
        },
        {
          id: 'swarm-not-in-manifest',
          title: 'Swarm outside the manifest',
          needs: 'swarm',
          covers: ['shipped.swarm-site', 'prompt.consent'],
          open: [{ label: 'Core check', dapp: 'core' }],
          do: [
            'Press **swarm_requestAccess (not in manifest)** and reject the prompt.',
            'Press **Request files:own**, **Add**, then the same button again.',
            'Press **Run**.',
          ],
          see: [
            'Before Add: Freedom’s own Swarm prompt, as on any site.',
            'After Add: it fails with `4100 not_in_manifest` and nothing opens.',
            'Every check of the run passes or is skipped.',
          ],
        },
        {
          id: 'swarm-site',
          title: 'A site that is not a dapp',
          needs: 'swarm',
          covers: ['shipped.swarm-site'],
          open: [{ label: 'Old manifest', dapp: 'legacy' }],
          do: [
            'Press **window.swarm.requestAccess**, approve, then **Publish**. Click the Swarm row on the Wallet tab.',
          ],
          see: ['The prompts and the permission screen of Freedom as it ships.'],
        },
      ],
    },
    {
      id: 'radicle',
      title: '11. Radicle',
      intro:
        'The Radicle node is isolated; nothing seeded or written leaves this computer. Creating the identity emptied the node, so restart once before this section if you have not since.',
      steps: [
        {
          id: 'radicle-prompts',
          title: 'Seed and write',
          needs: 'radicle',
          covers: ['prompt.per-call', 'prompt.per-call-radicle'],
          act: [{ label: 'Restart Freedom', action: 'restart' }],
          open: [{ label: 'Radicle check', dapp: 'radicle' }],
          do: [
            '**Request capabilities**, **Add**; leave Auto-approve unticked on the details page.',
            'Press **Run**, answering each prompt, then **Write one issue**.',
          ],
          see: [
            'Every prompt is drawn in the dApps pane as the Swarm ones are: Provider (the Radicle tag), Action, the repository, and Auto-approve, off.',
            'The issue prompt shows the title, the labels and the whole description, and its Action’s (i) says writes can’t be recalled once announced. Under its Action it says “*with Freedom Agent in control” only when the Agent holds the tab.',
          ],
        },
        {
          id: 'radicle-user-seeded',
          title: 'A repository you seeded yourself',
          needs: 'radicle',
          covers: ['prompt.per-call-radicle', 'prompt.per-call-auto'],
          open: [
            { label: 'The test repository', rad: true },
            { label: 'Radicle check', dapp: 'radicle' },
          ],
          do: [
            'Seed the repository with the button on Freedom’s own page.',
            'Press **Run** on Radicle check.',
          ],
          see: [
            'The unseed prompt has no Auto-approve row, and its Action’s (i) says you seeded this repository yourself, so unseeding it always asks. It asks even with Auto-approve ticked.',
          ],
        },
        {
          id: 'radicle-details',
          title: 'The Radicle tile',
          needs: 'radicle',
          covers: ['details.radicle', 'prompt.remove'],
          open: [
            { label: 'Radicle check', dapp: 'radicle' },
            { label: 'Details of Radicle check', details: 'radicle' },
          ],
          do: [
            'After the run the repository is unseeded. Press **Seed the test repository** on the Prompt lab, or run again up to the unseed prompt and reject it.',
            'Look at that dapp’s details page and press **Remove** in its Settings, then **Cancel**.',
          ],
          see: [
            'A **Radicle** tile: “Seeded 1”, and under it a terminal box with a bullet for the repository this dApp seeded: its `rad:` id cut short (whole on hover) and, at the right edge, `[copy | unseed]`, both words underlined. copy puts the id on the clipboard; unseed stops seeding it.',
            'The Remove dApp sheet, in the pane, has a Radicle row “1 seeded repo”, unticked: ticked, the repository stops being seeded.',
          ],
        },
        {
          id: 'radicle-folders',
          title: 'Seeded repositories in the explorer',
          needs: 'radicle',
          covers: ['explorer.folders'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'freedom://files', url: 'freedom://files' },
            { label: 'Details of Prompt lab', details: 'prompts' },
          ],
          do: [
            'Press **Seed the test repository** on the Prompt lab and allow it. Look at the explorer.',
            'Click the folder’s name. Open its “⋯” and choose **Open**, then **Copy**, and paste into a text editor.',
            'Search for the repository’s name, then for part of its `rad:` id. Open **Filter** and pick the Prompt lab under Author, then **Radicle** under Location, then All. Click the Name heading three times.',
            'Choose **Delete** in its menu; cancel. Choose it again and confirm.',
          ],
          see: [
            'The repository is a row of the one table, with a folder icon: its name (its `rad:` id until the node knows the name, and whenever Radicle is not running), the Prompt lab’s icon and the word “dApp” under Author, the Radicle icon under Location, and nothing under Added or Size. Resting on the row shows its `rad:` id. The Prompt lab is a test dApp, so the folder has the yellow **DEV** tag after its name, as a development file has.',
            'The usage line under the title does not change: it counts files only. A repository you seeded yourself on Freedom’s own page is not listed.',
            'The name and **Open** open the repository’s page in a new tab, as the Source link of a details page does. **Copy** puts the `rad:` id on the clipboard as text, and the “⋯” shows a green check for a moment.',
            'The folder’s menu is **Open**, **Copy** and, after a rule, **Delete** in red: no Mark and no Publish to Swarm. The search and the **Filter** (its dApp under Author, **Radicle** under Location) find it as they find files. While no heading is chosen the folders come before every file; a heading sorts folders and files together, and its third click puts the folders first again.',
            '**Delete** asks first and says it unseeds the repository on this node. Confirmed, the row goes, the details page’s Radicle tile no longer lists it, and the session log has a Settings line by User for it, “Settings: Unseeded rad:… (Radicle) for Prompt lab (DEV)”. It is what **unseed** on the details page does.',
          ],
        },
        {
          id: 'radicle-reconnect',
          title: 'Connecting again',
          needs: 'radicle',
          covers: ['prompt.consent-change'],
          open: [
            { label: 'Radicle check', dapp: 'radicle' },
            { label: 'Details of Radicle check', details: 'radicle' },
          ],
          do: ['Switch both Radicle rows off, press **radicle_requestAccess**.'],
          see: ['The Dapps sheet, never Radicle’s own connect prompt.'],
        },
      ],
    },
    {
      id: 'wallet',
      title: '12. Wallet',
      steps: [
        {
          id: 'wallet-connect',
          title: 'Connect and disconnect',
          covers: ['shipped.wallet', 'details.wallet'],
          open: [
            { label: 'Wallet dapp', dapp: 'wallet' },
            { label: 'Details of Wallet dapp', details: 'wallet' },
          ],
          do: [
            '**Request files** and **Add**.',
            '**Connect a wallet**, **Ask for a signature**, then **Ask for a transaction of 0** and reject it.',
            'On the details page press **Disconnect**.',
          ],
          see: [
            'The wallet’s prompts are unchanged and stay on the Wallet tab.',
            'A **Wallet** tile, last in the left column: the account in a pill with the chain’s icon and a copy button, and a red **Disconnect**. The tile is gone after Disconnect.',
          ],
        },
      ],
    },
    {
      id: 'agent',
      title: '13. Freedom Agent',
      intro:
        'The Agent here is driven by a script, not a model. Connect it once, then open the Agent from a new empty tab (it takes the tab it starts on) and type the words given in each step. It understands nothing else.',
      steps: [
        {
          id: 'agent-switches',
          title: 'The switches',
          covers: ['pane.agent-switches'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          act: [{ label: 'Connect the scripted Agent', action: 'model' }],
          do: ['Press the action.', 'Turn both Agent switches on in the pane’s **Settings**.'],
          see: ['The switches are in the pane only: freedom://files has none. The session log has a Settings line for each, by User: “Settings: "Agent can read shared files" turned on” and “Settings: "Agent can add shared files" turned on”. Neither is the Agent’s line.'],
        },
        {
          id: 'agent-read',
          title: 'List and read',
          covers: ['agent.tools'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          do: [
            'Make sure a shared text exists that is not a test dApp’s (Add).',
            'Open the Agent, start a new chat and say “list files”, then “read a file”.',
          ],
          see: [
            'Shared files only, none with a **DEV** tag.',
            'The session log in the pane has a line by **Agent** for the conversation, under the **Files** label: “Agent  ▸ Files: Read 1 shared file, listed shared files”; it opens to each file listed and read, with its author, name, type and size.',
          ],
        },
        {
          id: 'agent-add',
          title: 'Add a file',
          covers: ['agent.add-approval'],
          do: ['Say “add a file” and decline. Say it again and approve. Say it a third time.'],
          see: [
            'The approval names the file, its type and size.',
            'The third one says it replaces a file the Agent added before.',
            'The file is in freedom://files with Freedom Agent’s symbol (the toolbar’s Agent button’s) and the word “Agent” under Author, plain: no link, no arrow.',
          ],
        },
        {
          id: 'agent-safe',
          title: 'A safe on a tab the Agent holds',
          covers: [
            'agent.held-tab',
            'prompt.custody-safe-read',
            'prompt.custody-write',
            'banner.agent',
            'indicator.blue',
          ],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Say “hold prompts”. Switch to the tab the Agent opened.',
            'Press **Read the value**: press the (i), then **Reject**, then read again. Reload, read, **Allow**, read again.',
            'Press **Set a value**.',
          ],
          see: [
            'On the tab the Agent holds, the **dApp** label and the banner are blue: “Agent in control”, with no other line.',
            'The read prompt is titled “Safe read”: Provider (the Safe tag), Action “Read values” with “*with Freedom Agent in control” under it, and an amber box of two sentences, each with its sign: “If a dApp reads and displays data from its Safe **while the tab is under Freedom Agent control**, Freedom Agent may be able to view the data.” and “If this dApp displays sensitive data on-screen, it is recommended that you reject this request.”',
            'Its (i): “If granted, reads are allowed until this page is closed or Freedom Agent lets go of the tab.”',
            'Refused: `4100 agent_custody`, and the next read does not ask. Allowed: the next read does not ask either.',
            'The write prompt, “Safe write”, shows Provider, Action “Write a value” and Size, never the key or the value; its (i) says so.',
          ],
        },
        {
          id: 'agent-files',
          title: 'Files on a tab the Agent holds',
          covers: ['prompt.custody-write'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['In the same tab press every Files button.'],
          see: [
            'Each write asks (“Write a file”, …) with Provider, Action, File, Type, Size and Visibility, and its content under “Content”, cut at 2,000 characters with a line saying so; a rename shows both names.',
            'Reject fails it with `4100 agent_custody`.',
          ],
        },
        {
          id: 'agent-swarm',
          title: 'Swarm and Radicle on a tab the Agent holds',
          needs: 'swarm',
          covers: ['prompt.per-call-swarm', 'prompt.per-call-radicle', 'prompt.per-call-auto'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          do: [
            'Tick **Auto-approve** on “Publish from your node”, then **Publish** in the held tab and reject it.',
            'Open an issue from the held tab.',
          ],
          see: [
            'It asks in spite of Auto-approve, with “*with Freedom Agent in control” under its Action and no Auto-approve row; refusing it is `4100 agent_custody`.',
            'The issue prompt shows the issue’s text.',
          ],
        },
        {
          id: 'agent-control-off',
          title: 'Allow Freedom Agent control, off',
          covers: ['details.agent-control', 'details.settings'],
          open: [
            { label: 'Details of Prompt lab', details: 'prompts' },
            { label: 'Prompt lab', dapp: 'prompts' },
          ],
          do: [
            'On the details page, under **Settings**, switch **Allow Freedom Agent control** off.',
            'In the tab the Agent holds press **Set a value**, **Read the value** and a Files write button.',
            'In a tab of your own press the same buttons. Then switch the setting on again.',
          ],
          see: [
            'The row reads “Lets Freedom Agent use this dApp on tabs it holds.” and is on until you switch it off.',
            'Off, in the held tab: each of them fails at once with `4100 agent_custody` and no prompt is drawn. The session log has them as refused (Agent tab), and one line saying safe reads are refused because Freedom Agent control is off for this dApp; the visit they are in, and the “Held the tab” line beside it, are by **Agent** under the dApp’s name.',
            'In your own tab everything works as before. On again, the held tab asks as it did.',
          ],
        },
        {
          id: 'agent-release',
          title: 'Take the tab back',
          covers: ['agent.held-tab'],
          do: [
            'Take the tab from the Agent (its badge in the tab strip), then write a file and read the safe.',
          ],
          see: ['Nothing asks any more.'],
        },
      ],
    },
    {
      id: 'look',
      title: '14. Looks and edges',
      steps: [
        {
          id: 'look-themes',
          title: 'Light and dark',
          covers: ['look.themes'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
            { label: 'Details of Files check', details: 'files' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Switch the theme in Settings and look at the pane, a sheet, a notice and the three pages in both.',
          ],
          see: ['Everything is readable; warnings, tags and buttons keep their contrast.'],
        },
        {
          id: 'look-narrow',
          title: 'A narrow window',
          covers: ['look.narrow'],
          open: [
            { label: 'freedom://files', url: 'freedom://files' },
            { label: 'Details of Prompt lab', details: 'prompts' },
          ],
          do: ['Make the window as narrow as it goes with the sidebar open.'],
          see: ['Tables scroll or wrap; nothing is cut off and no button is out of reach.'],
        },
        {
          id: 'look-private',
          title: 'A private window',
          covers: ['look.private'],
          do: ['Open a private window and go to Prompt lab’s address.'],
          see: ['No **dApp** label, no dApps pane, and the page says `window.dapp` is absent.'],
        },
        {
          id: 'developer-off',
          title: 'The development realm',
          covers: ['pane.developer'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: [
            'Turn **Development realm** off in Developer settings and reload Prompt lab.',
            'Press the action and turn it on again.',
          ],
          see: [
            'Off: the **DEV** tag goes from the header and so does the **Wipe dev data** row, the page has no `window.dapp`, test dapps stay listed.',
            'On asks for the unlock.',
          ],
        },
        {
          id: 'remove-dapp',
          title: 'Remove a dapp',
          covers: ['details.remove', 'prompt.remove'],
          open: [
            { label: 'Details of Files check', details: 'files' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Under **Settings**, press **Export** on “Export this dApp’s data” and choose a folder.',
            'Press the red **Remove** on “Remove this dApp”, look at the sheet in the pane, then **Remove** with the shared files kept.',
          ],
          see: [
            'The sheet is titled “Remove dApp” and names the dApp. One table: Action “Delete dApp & data” with an (i), one divider, then a row per thing deleted, set in a little with no lines between, each with its provider’s tag, its figures and a checkbox: Safe keys and private files ticked and locked, its shared files unticked.',
            'An amber box: “Deleted data cannot be recovered. Make sure to export any important data from this dApp’s details page before continuing.” **Cancel** and a red-outlined **Remove**.',
            'The launcher opens without the tile; its shared files are still in the explorer.',
          ],
        },
      ],
    },
    {
      id: 'end',
      title: '15. Another identity, and the end',
      intro: 'These replace the identity or wipe the test data, so keep them for last.',
      steps: [
        {
          id: 'new-identity',
          title: 'A different recovery phrase',
          covers: ['pane.setup', 'details.previous-identity', 'explorer.previous-identity'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Details of Prompt lab', details: 'prompts' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          act: [
            { label: 'Set the identity aside and restart', action: 'new-identity' },
            { label: 'Bring the first identity back', action: 'old-identity' },
          ],
          do: [
            'Put a value in Prompt lab’s safe, then press the first action.',
            'Before creating anything, use Prompt lab. Then create a new identity and look at the pages.',
            'Press the second action at the end.',
          ],
          see: [
            'Without an identity: the pane and every page are the create identity screen, with nothing listed; calls fail with `4100 no_identity`.',
            'With the new one: the dapps are listed again; “From a previous identity” in the Safe tile and, in an amber line above the table, in the explorer, size and **Delete** only.',
            'With the first one back everything is readable again.',
          ],
        },
        {
          id: 'wipe-dev',
          title: 'Wipe dev data',
          covers: ['pane.developer'],
          open: [{ label: 'freedom://dapps', url: 'freedom://dapps' }],
          do: ['Look at the line beside **Wipe dev data** in Developer settings, then press the button and confirm.'],
          see: [
            'The line counts the dev dApps and their bytes (“3 dev dApps · 12 KB”).',
            'Every DEV dapp and file is gone; the Swarm and IPFS ones stay.',
            'This guide keeps your answers.',
          ],
        },
      ],
    },
  ];

  return { SECTIONS, UI_INVENTORY };
});
