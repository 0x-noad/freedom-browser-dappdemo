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
    'pane.log': 'the Session log section',
    'log.page': 'freedom://dapps/log',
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
    'notice.key-change': 'Signing key changed: Revoked permissions, Re-add and Remove…',
    'notice.missing': 'Error reading this dApp: no manifest',
    'notice.invalid': 'Error reading this dApp: an invalid manifest',
    'launcher.empty': 'No dApps yet',
    'launcher.tiles': 'tiles, and the Development heading',
    'launcher.badges': 'one badge at most per tile',
    'details.title': 'title bar and Launch',
    'details.dapp': 'the Dapp section',
    'details.links': 'homepage, source and author links',
    'details.rows': 'capability rows: enabled, always allow, Revoke',
    'details.pause': 'Enabled, for the whole dapp',
    'details.activity': 'the activity log by visit, its filter and Clear',
    'details.pending': 'the pending line',
    'details.safe': 'the Safe section',
    'details.safe-locked': 'the Safe section while locked',
    'details.files': 'the Files section and the allowance',
    'details.swarm': 'the Swarm section',
    'details.radicle': 'the Radicle section',
    'details.unknown-provider': 'a section for a provider this browser lacks',
    'details.wallet': 'the Wallet section',
    'details.previous-build': 'data held from a previous build',
    'details.previous-identity': 'data of a previous identity',
    'details.remove': 'Remove dApp and Export its data on the details page',
    'details.not-found': 'No such dapp',
    'explorer.empty': 'No files yet',
    'explorer.list': 'the list, sort and filters',
    'explorer.inspector': 'the inspector',
    'explorer.mark': 'Share and Make private',
    'explorer.export': 'Export',
    'explorer.delete': 'Delete and its confirm',
    'explorer.add': 'Add files',
    'explorer.location': 'local, Swarm, dApp-reported',
    'explorer.dev': 'the Development heading',
    'explorer.storage': 'the cap and the allowances',
    'explorer.agent': 'the Agent switches',
    'explorer.sealed': 'the unlock screen alone while sealed',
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
            'Each shows **Identity needed**, “Create an identity to use dApps” and **Create identity**, and nothing else: no list, no figure, no control.',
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
            'Press **Request files**. The identity setup opens.',
            'Close the setup.',
            'Press **Request files** again.',
          ],
          see: [
            'The first request fails with `4100 no_identity`.',
            'The second fails at once and nothing opens.',
          ],
        },
        {
          id: 'request-create',
          title: 'Create the identity from a request',
          covers: ['prompt.create-identity', 'prompt.consent'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Reload the Prompt lab and press **Request everything**.',
            'Go through the setup. Pick any password and keep it for the rest of the test.',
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
            'dApps: “No dApps yet”.',
            'Files: “No files yet”, with **Add files…** on.',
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
            'The sheet is titled “Add dApp”. Its header: the icon, the name with a yellow **DEV** tag, the key `dev:prompts:…` with a copy button, a red **unsigned** tag and the version.',
            'The description in quotes behind a bar, as the dApp’s own words.',
            '“Requested permissions”: nine rows, each tagged with its provider’s icon and name, its toggle on, its reason in quotes beneath.',
            'Each (i) opens a blue note under its row; no row has anything else to tick: no always-allow, and no postage line under the list.',
            'One amber box after the list: “Not signed by its author”.',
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
          see: ['A green **signed** tag in the header, and no warning box.'],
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
            'Its (i): “The installed version of Freedom does not support the “camera” provider. As a result, this dApp may not work as intended.”',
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
            'The same words in the sheet’s warning box, under “Not signed by its author”. (A release is named instead, “Requires Freedom Browser v…^”, once this build knows one that has that specification.) Nothing is blocked: the page’s own request still opens it.',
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
            'Each line has its time, its type in a word and a colour (**dapp** purple, **change** beige, **agent** blue, **session** uncoloured) and what happened.',
            'Each visit of a dapp is one line with its name, its number of calls and “to now” or the time it ended; it opens to the calls it made. The two writes of the same file are one line with ×2; the safe line names no key.',
            'Pausing ends the visit and resuming starts another. Each pause, resume and switch is a line.',
            '**› view previous session logs** is the first line once an earlier session exists (after a restart).',
          ],
        },
        {
          id: 'log-page',
          title: 'The log page',
          covers: ['log.page'],
          open: [{ label: 'freedom://dapps/log', url: 'freedom://dapps/log' }],
          do: [
            'Filter by a dapp, by type and by provider, then set the filters back to All.',
            'Press **Clear** and confirm.',
          ],
          see: [
            'Every session, newest first, each under its **new session** line and drawn as in the pane.',
            'The filters narrow the rows; a removed dapp’s rows stay, tagged “removed”.',
            'Clear asks first, then leaves one “log cleared” row under the current session. It never asks for an unlock.',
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
          covers: ['launcher.tiles', 'explorer.dev'],
          open: [{ label: 'freedom://dapps', url: 'freedom://dapps' }],
          see: [
            'One tile per dapp with icon, name, key and version; the Prompt lab has a letter for an icon.',
            'Test dapps sit under **Development**; the Swarm and IPFS ones above it.',
            'A tile opens the details page and does nothing else.',
          ],
        },
        {
          id: 'details-dapp',
          title: 'Title bar and Dapp section',
          covers: ['details.title', 'details.dapp', 'details.links'],
          open: [
            { label: 'Details of Changing dapp', details: 'changing' },
            { label: 'Details of Signed check', details: 'signed' },
          ],
          do: ['Press **Launch**.', 'Click the homepage, the source and the author’s address.'],
          see: [
            'Icon, name, key, the description as the dapp’s own words.',
            'Version, root reference, signing key or the unsigned warning, when it was added.',
            'Links are shown in full and open a new tab only when clicked. The `rad:` source opens Freedom’s repository page.',
            'The sections come in the order Dapp, Safe, Files, Swarm, Radicle, Remove.',
          ],
        },
        {
          id: 'details-rows',
          title: 'Capability rows',
          covers: ['details.rows'],
          open: [
            { label: 'Details of Prompt lab', details: 'prompts' },
            { label: 'Prompt lab', dapp: 'prompts' },
          ],
          do: [
            'Untick **enabled** on `files:own` and write from the page; tick it again.',
            'Tick and untick **always allow** on a Swarm row.',
            '**Revoke** `files:read`.',
          ],
          see: [
            'Off: the write fails with `4100 disabled`. On: it works without a sheet.',
            'The Safe and Files rows have no always allow.',
            'A revoked row stays listed as “Not granted.”',
          ],
        },
        {
          id: 'details-unknown',
          title: 'A section for a missing provider',
          covers: ['details.unknown-provider'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          see: [
            'A `camera` section after the known ones: “This browser does not have this provider.”',
          ],
        },
        {
          id: 'details-pause',
          title: 'Enabled, for the whole dapp',
          covers: ['details.pause', 'launcher.badges'],
          open: [
            { label: 'Details of Files check', details: 'files' },
            { label: 'freedom://dapps', url: 'freedom://dapps' },
          ],
          do: ['Untick **enabled** in the Dapp section, look at the launcher, tick it again.'],
          see: [
            'A **paused** tag on the page, a “paused” badge on the tile, a grey **dApp** label on the dapp’s tab.',
          ],
        },
        {
          id: 'details-activity',
          title: 'Activity',
          covers: ['details.activity'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          do: [
            'Write a file and set a safe value from the Prompt lab, look, choose a provider in the filter, then press **Clear**.',
          ],
          see: [
            'The entries are grouped by visit, newest first. File writes name the file, its mark and size. Safe writes never name a key.',
            'Each line says how it was answered: by its grant, always allow, you approved, you refused.',
            'Clear empties this list and nothing else: the same entries are still in the session log.',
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
          title: 'The Safe section',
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
            'Usage of 64 MB and of 1000 keys.',
            'Keys with kind, size and date; no value anywhere.',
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
            '**Export** to a folder of yours, open it.',
            '**Delete** one key, then **Delete all**.',
          ],
          see: ['The folder holds one file per key and an `index.json`.', 'Delete all asks first.'],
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
          covers: ['explorer.list', 'explorer.dev'],
          open: [
            { label: 'Files check', dapp: 'files' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Press **Seed sample files** on Files check.',
            'Try every sort, the author filter and the mark filter.',
          ],
          see: [
            'Author, visibility, type, size, date and location for every file, private ones included.',
            'Files of test dapps sit under **Development**.',
          ],
        },
        {
          id: 'files-inspector',
          title: 'The inspector and the location',
          covers: ['explorer.inspector', 'explorer.location'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Press **Write a picture** and **Record a publication** on the Prompt lab.',
            'Click `picture.png` in the explorer.',
          ],
          see: [
            'Location “Swarm (dApp-reported)”.',
            'The inspector shows the file’s facts and a Swarm group with the reference and a link that opens only when clicked.',
          ],
        },
        {
          id: 'files-mark',
          title: 'Share and make private',
          covers: ['explorer.mark'],
          open: [
            { label: 'Files check', dapp: 'files' },
            { label: 'Shared reader', dapp: 'reader' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Add the Shared reader, press **Watch for changes** and **List**.',
            'In the explorer press **Make private** on a shared file, list again, then **Share** it.',
          ],
          see: [
            'The reader sees shared files only, with the author’s key.',
            'A file made private disappears for the reader, with a `deleted` event; shared again it returns.',
          ],
        },
        {
          id: 'files-export',
          title: 'Export and delete',
          covers: ['explorer.export', 'explorer.delete'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          do: [
            'Export one file from its row. Tick three and press **Export**.',
            'Tick two, one of them shared, and press **Delete**.',
          ],
          see: [
            'The export folder has the files and an `index.json` naming author, mark, type and CID.',
            'The confirm says dapps reading a shared file will see it go.',
          ],
        },
        {
          id: 'files-add',
          title: 'Add files',
          covers: ['explorer.add'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          do: ['Press **Add files…** and pick a text file and a picture of yours.'],
          see: [
            'They are listed above **Development** with author `user`, shared, and no mark button.',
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
            'Follow **Set on the details page** for a dapp, change its allowance to 2 GB and back.',
          ],
          see: [
            'The cap says where it is set. Each dapp shows its use of its allowance.',
            'The details page splits use into shared and private; the choices are 1, 2, 4 and 8 GB.',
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
            'The prompt is titled “More storage”: a table with Provider (the Files tag), Action “Increase storage”, the file with its size, and Used.',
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
          do: ['Press the action and look. Press **Unlock** in the Safe section.'],
          see: [
            'Safe: usage, **Unlock** and **Delete all**, no keys and no Export. Files and Activity are unaffected.',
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
            'Lock before each: always allow on; **Resume** after a pause; an Agent switch on; a higher allowance; a higher cap; **Share** on a private file; **Add** on a sheet with a new row.',
            'While locked: always allow off, revoke, pause, make private, delete, Remove dApp.',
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
            'Files and the details page show the same unlock screen and nothing else: no figures.',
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
            'launcher.badges',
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
            'The notice is titled “Update”, “was updated” under the name: a table with Version (old → new), Signing (“Not signed”) and Build, then the warning “Not signed by its author”, the blue note, **Decline** and **OK**.',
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
            '“Requested permissions”: what the new build asks for, tagged, on, with its reason. “Relinquished permissions”: what it gave up, struck through, with no toggle.',
            'After **OK** the row left on is held and the one switched off is not.',
            'After Decline the notice can be reviewed again and calls still fail.',
          ],
        },
        {
          id: 'update-newer',
          title: 'An update for a newer Freedom',
          covers: ['launcher.badges', 'details.dapp', 'banner.needs-newer'],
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
            'The notice carries the tag, the tile the badge, the details page “9 or newer” with a mark.',
            'Once approved the banner and the label are red: “Update Freedom”, “Requires Freedom BrowserSpec v9.”.',
          ],
        },
        {
          id: 'update-missing',
          title: 'The manifest goes missing',
          covers: ['notice.missing', 'banner.error-reading', 'indicator.red', 'launcher.badges', 'details.pending'],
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
            'Press **Settings ↗**, come back to the tab, click the label again and press **Dismiss**.',
          ],
          see: [
            'The banner and the label are red: “Error reading this dApp”, with no other line and no arrow button; its three icon buttons still work.',
            'The label opens the notice, titled “Error reading this dApp”, “can’t be read” under the name: a red box “Its new build has no manifest. Nothing runs until a valid build arrives.”, then Permissions “kept, unused” and Auto-approve “turned off”.',
            '**Settings ↗** opens the dApp’s details page in a new tab; **Dismiss** closes the notice. The tile says “manifest missing”.',
            'Calls fail with `4100 no_manifest`.',
          ],
        },
        {
          id: 'update-invalid',
          title: 'The manifest is invalid',
          covers: ['notice.invalid', 'banner.error-reading', 'launcher.badges'],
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
            'An ordinary notice whose Signing row reads “New key, endorsed by the previous”; the tag says “signed · key rotated”.',
          ],
        },
        {
          id: 'key-change',
          title: 'Another key',
          covers: ['notice.key-change', 'banner.key-change', 'indicator.red', 'launcher.badges', 'prompt.remove'],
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
            'Review again and press **Re-add**, then **Add**.',
          ],
          see: [
            '“Signing key changed”, “is signed by a new key” under the name; a red box: “This dApp’s latest build is signed by a different key. This new build will have no access to the previous build’s data.”',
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
            'A “Previous build” row with **Export** and **Delete** only, in the Safe section and in the explorer.',
            'The shared file is still in the explorer, now with author `user`.',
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
          do: ['Reload, **Review**, look. Press **Re-add** if you want to go on with it.'],
          see: [
            'The same warning as for another key; once re-added, the sheet carries the **unsigned** tag and the warning box.',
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
            'Give it the four Swarm rows through **Request everything**, with always allow off on the details page.',
            'Press **Publish**, **Create a feed**, **Write to the feed**, **Sign a chunk**, **Send a message**. Reject one of them. Press the (i) of the publish prompt’s Action.',
          ],
          see: [
            'Each prompt is drawn in the dApps pane with the dApp’s header (“wants to publish”, …) and one table: Provider (the Swarm tag), Action (“Publish a file”, “Create a Feed”, “Write a Feed entry”, “Sign a chunk”, “Broadcast a message”), then what is sent (name, type, size, feed, topic), then **Auto-approve**, off.',
            '**Reject** and **Allow**, nothing more specific. The publish Action’s (i): “Publishes to the Swarm network from your node, using your postage.”',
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
            'On the details page turn always allow on for feeds too, and write to the feed.',
            'Lock and write to the feed.',
          ],
          see: [
            'The (i) says the dApp then publishes without asking, and where to turn it off.',
            'The second publish asks nothing; the details page shows always allow on for publish, and the session log has the change.',
            'No prompt for the feed either, and the activity log says “always allow”.',
            'Locked: the unlock prompt only.',
          ],
        },
        {
          id: 'swarm-details',
          title: 'The Swarm section and a verified publication',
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
            'The section lists the publisher identity, the feed and the publish history, with links.',
            'The published file’s location is “Swarm”, verified by Freedom in the inspector.',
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
          do: ['Revoke the four Swarm rows, press **swarm_requestAccess** on the page.'],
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
            '**Request capabilities**, **Add** with always allow off.',
            'Press **Run**, answering each prompt, then **Write one issue**.',
          ],
          see: [
            'Every prompt is drawn in the dApps pane as the Swarm ones are: Provider (the Radicle tag), Action, the repository, and Auto-approve, off.',
            'The issue prompt shows the title, the labels and the whole description, and its Action’s (i) says writes can’t be recalled once announced. It carries the “Agent in control” tag only when the Agent holds the tab.',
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
            'The unseed prompt has no Auto-approve row, and its Action’s (i) says you seeded this repository yourself, so stopping it always asks. It asks even with always allow on.',
          ],
        },
        {
          id: 'radicle-details',
          title: 'The Radicle section',
          needs: 'radicle',
          covers: ['details.radicle', 'prompt.remove'],
          open: [
            { label: 'Radicle check', dapp: 'radicle' },
            { label: 'Details of Radicle check', details: 'radicle' },
          ],
          do: [
            'After the run the repository is unseeded. Press **Seed the test repository** on the Prompt lab, or run again up to the unseed prompt and reject it.',
            'Look at that dapp’s details page and press **Remove dApp**, then **Cancel**.',
          ],
          see: [
            'The repository this dapp seeded, with **Unseed**.',
            'The Remove dApp sheet, in the pane, has a Radicle row “1 seeded repo”, unticked: ticked, the repository stops being seeded.',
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
          do: ['Revoke both rows, press **radicle_requestAccess**.'],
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
            'A **Wallet** section with the account and the chain, gone after Disconnect.',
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
          covers: ['pane.agent-switches', 'explorer.agent'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          act: [{ label: 'Connect the scripted Agent', action: 'model' }],
          do: ['Press the action.', 'Turn both Agent switches on in the pane.'],
          see: ['The explorer shows the same switches on, and the summary says “read + add”.'],
        },
        {
          id: 'agent-read',
          title: 'List and read',
          covers: ['agent.tools', 'explorer.agent'],
          open: [{ label: 'freedom://files', url: 'freedom://files' }],
          do: [
            'Make sure a shared text exists outside Development (Add files).',
            'Open the Agent, start a new chat and say “list files”, then “read a file”.',
          ],
          see: [
            'Shared files only, none from Development.',
            'The session log in the pane has a blue **Agent** row for the conversation; it opens to each file listed and read, with its author, name, type and size.',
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
            'The file is in freedom://files with author `agent`.',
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
            'The read prompt is titled “Safe read”, with the blue “Agent in control” tag: Provider (the Safe tag), Action “Read values”, and an amber box of two sentences, each with its sign: “If a dApp reads and displays data from its Safe **while the tab is under Freedom Agent control**, Freedom Agent may be able to view the data.” and “If this dApp displays sensitive data on-screen, it is recommended that you reject this request.”',
            'Its (i): “If granted, reads will be allowed for the full duration that Freedom Agent holds the tab.”',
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
            'Turn always allow on for publish, then **Publish** in the held tab and reject it.',
            'Open an issue from the held tab.',
          ],
          see: [
            'It asks in spite of always allow, with the “Agent in control” tag and no Auto-approve row; refusing it is `4100 agent_custody`.',
            'The issue prompt shows the issue’s text.',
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
            'Press **Export its data…** and choose a folder.',
            'Press **Remove dApp**, look at the sheet in the pane, then **Remove** with the shared files kept.',
          ],
          see: [
            'The sheet is titled “Remove dApp” and names the dApp. One table: Action “Delete dApp & data”, then a row per thing deleted, each with its provider’s tag, its figures and a checkbox: Safe keys and private files ticked and locked, its shared files unticked.',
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
            'With the new one: the dapps are listed again; “From a previous identity” in the Safe section and in the explorer, size and **Delete** only.',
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
