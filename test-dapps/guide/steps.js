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
   * "experimental" tag (no provider is), and the "damaged" lines of a store.
   */
  const UI_INVENTORY = {
    'indicator.hidden': 'no label on a site that is not a dapp',
    'indicator.grey': 'grey: not added, or paused',
    'indicator.connected': 'purple: connected',
    'indicator.dot': 'dot: a request, an update or the first unlock waits',
    'indicator.narrow': 'just d on a narrow window',
    'indicator.click': 'clicking it opens the pane and recalls a request',
    'banner.not-dapp': 'This site is not a dapp',
    'banner.not-added': 'Dapp, not added, with Add',
    'banner.create-identity': 'Create identity',
    'banner.waiting': 'A request is waiting, with Show request',
    'banner.connected': 'Connected, provider lines, Details, Pause, Files',
    'banner.paused': 'Paused, with Resume',
    'banner.update': 'Update pending, with Review',
    'banner.key-change': 'Signing key changed',
    'banner.missing': 'Manifest missing',
    'banner.invalid': 'Manifest invalid',
    'banner.needs-newer': 'Needs Freedom spec n or newer',
    'pane.setup': 'the pane before an identity exists',
    'pane.summary': 'the summary figures',
    'pane.sections': 'five collapsible headers, kept per profile',
    'pane.sealed': 'the unlock screen alone, until the first unlock',
    'pane.log': 'the Session log section',
    'log.page': 'freedom://dapps/log',
    'pane.list': 'the Dapps list, purple while connected in a tab',
    'pane.cap': 'Total dapp storage',
    'pane.identity': 'locked, with Unlock',
    'pane.previous-identity': 'the previous identity line',
    'pane.links': 'the three page links',
    'pane.agent-switches': 'the Freedom Agent switches',
    'pane.developer': 'Developer settings, the tag and Wipe dev data',
    'prompt.consent': 'the sheet, first time',
    'prompt.consent-change': 'the sheet, later',
    'prompt.consent-disclosures': 'the fixed sentences of the Files and Radicle rows',
    'prompt.consent-always': 'the always-allow ticks',
    'prompt.consent-decline': 'Don’t add, and the refusals after it',
    'prompt.consent-ungrantable': 'a row this browser cannot grant',
    'prompt.consent-signed': 'the signed tag',
    'prompt.consent-unsigned': 'the unsigned warning',
    'prompt.consent-needs-newer': 'the newer host tag',
    'prompt.consent-raw-key': 'a raw key, cut short, with Copy',
    'prompt.consent-back': 'Back keeps the request waiting',
    'prompt.consent-background': 'a request from a background tab',
    'prompt.consent-busy': 'a second request while a sheet is open',
    'prompt.create-identity': 'the create identity step',
    'prompt.unlock': 'the unlock prompt of a call',
    'prompt.unlock-background': 'a call waiting for an unlock elsewhere',
    'prompt.storage': 'the storage prompt',
    'prompt.custody-write': 'a write on a tab the Agent holds',
    'prompt.custody-safe-read': 'the first safe read on a tab the Agent holds',
    'notice.update': 'Dapp updated',
    'notice.update-rows': 'added and dropped access in the notice',
    'notice.signing': 'the signing line: same key, rotated, unsigned',
    'notice.references': 'the references in the notice',
    'notice.tab': 'a notice hides with its tab and comes back with it',
    'notice.key-change': 'Signing key changed, Re-add and Remove',
    'notice.missing': 'Manifest missing',
    'notice.invalid': 'Manifest invalid',
    'launcher.empty': 'No dapps yet',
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
    'details.remove': 'the remove confirm',
    'details.not-found': 'No such dapp',
    'explorer.empty': 'No files yet',
    'explorer.list': 'the list, sort and filters',
    'explorer.inspector': 'the inspector',
    'explorer.mark': 'Share and Make private',
    'explorer.export': 'Export',
    'explorer.delete': 'Delete and its confirm',
    'explorer.add': 'Add files',
    'explorer.location': 'local, Swarm, dapp-reported',
    'explorer.dev': 'the Development heading',
    'explorer.storage': 'the cap and the allowances',
    'explorer.agent': 'the Agent switches',
    'explorer.sealed': 'the unlock screen alone while sealed',
    'explorer.previous-build': 'Previous build rows',
    'explorer.previous-identity': 'the previous identity entry',
    'shipped.swarm-prompts': 'publish, feed, signing and message prompts over the dApps tab',
    'shipped.swarm-manage': 'Managed in Dapps',
    'shipped.swarm-site': 'the shipped Swarm prompt on a site that is not a dapp',
    'shipped.radicle-prompts': 'seed, unseed and write prompts over the dApps tab',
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
          covers: ['pane.setup', 'banner.not-dapp', 'pane.links', 'pane.developer'],
          open: [{ label: 'A site without a manifest', dapp: 'nomanifest' }],
          do: [
            'Open the sidebar and pick the **Dapps** tab.',
            'Open **Developer settings** at the bottom.',
          ],
          see: [
            'Only the **Wallet** and **Dapps** tabs.',
            'The banner says “This site is not a dapp”.',
            'The summary shows zeros and “No identity yet”, with **Create identity**.',
            'The tag “Development realm on” above the closed group; **Wipe dev data** inside it.',
          ],
        },
        {
          id: 'pages-empty',
          title: 'The two pages while empty',
          covers: ['launcher.empty', 'explorer.empty'],
          open: [
            { label: 'freedom://dapps', url: 'freedom://dapps' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          see: [
            'Dapps: “No dapps yet”.',
            'Files: a line about needing an identity, an empty list, **Add files…** off.',
          ],
        },
        {
          id: 'banner-create',
          title: 'A dapp’s banner without an identity',
          covers: ['indicator.grey', 'banner.create-identity'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          see: [
            'A grey **dApp** label in the address bar.',
            'The banner says “Dapps keep their data under your identity.” with **Create identity** in place of **Add**.',
            'The dapp’s icon is a letter: its icon does not exist.',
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
            'Leave the sheet open for the next step.',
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
            'prompt.consent-always',
            'prompt.consent-unsigned',
            'indicator.dot',
          ],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['With no sheet open, press **Request everything**.'],
          see: [
            'The key `dev:prompts:…` stands first, with a **dev** tag; name, version and description are smaller and marked as the dapp’s own words.',
            '“This dapp is not signed by its author.”',
            'Nine rows, all ticked, each with its reason beneath.',
            'The two Files rows and the Radicle signing row carry their fixed sentence.',
            'Swarm and Radicle rows have “Always allow”, unticked.',
            '“Publishing spends your Swarm postage.” below the rows.',
            'The longest name, reason and description wrap without breaking the sheet.',
            'The **dApp** label is grey with a dot.',
          ],
        },
        {
          id: 'sheet-decline',
          title: 'Don’t add',
          covers: ['prompt.consent-decline', 'banner.not-added'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['Press **Don’t add**.', 'Press **Request files** four times.'],
          see: [
            'The request fails with `4001 user_rejected`.',
            'Every further request fails at once with no sheet; from the third on it says `cooldown`.',
            'The banner says “Dapp, not added” with **Add**.',
          ],
        },
        {
          id: 'sheet-add',
          title: 'Add, with some rows refused',
          covers: ['prompt.consent', 'prompt.consent-always', 'indicator.connected', 'banner.connected'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Reload, press **Request everything**.',
            'Untick both Radicle rows. Tick “Always allow” on one Swarm row.',
            'Press **Add**, then **What do I hold?**',
          ],
          see: [
            'The log lists what you left ticked.',
            'The **dApp** label is purple.',
            'The banner says “Connected” with one line per provider; the always-allowed row says so.',
          ],
        },
        {
          id: 'sheet-change',
          title: 'A later sheet',
          covers: ['prompt.consent-change'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Press **Request everything** again.',
            'Untick one row you hold, tick one Radicle row, press **Add**.',
          ],
          see: [
            'The sheet is titled “Change access”. Rows you hold are ticked, the Radicle rows are not.',
            'Afterwards the unticked row is gone and the new one is held.',
            'Pressing **Request files and safe** when exactly that is held shows no sheet.',
          ],
        },
        {
          id: 'sheet-back',
          title: 'Leave a sheet and come back',
          covers: ['prompt.consent-back', 'banner.waiting', 'indicator.click', 'indicator.dot'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Press **Request everything**, then the arrow at the top of the sheet.',
            'Press **Show request** in the banner.',
            'Close the sidebar, then click the **dApp** label.',
            'Reload the page while the sheet is open.',
          ],
          see: [
            'After the arrow the banner says “A request is waiting”.',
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
            'Open the pane on Files check and press **Add** in the banner, then **Add** on the sheet.',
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
          see: ['A **signed** tag in place of the warning.'],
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
            'Press the action, reload Changing dapp, press **Add** in the banner.',
            'Press **Don’t add**.',
          ],
          see: [
            'A faded `camera:capture` row that cannot be ticked, and a line naming the missing provider.',
          ],
        },
        {
          id: 'sheet-needs-newer',
          title: 'A dapp made for a newer Freedom',
          covers: ['prompt.consent-needs-newer', 'banner.needs-newer'],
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
            'Press the first action, reload, look at the banner, press **Add**, look at the sheet, **Don’t add**.',
            'Press the second action, reload, **Request**, **Add**, then **Store a file and a value**.',
          ],
          see: [
            '“Needs Freedom spec 9 or newer” in the banner and on the sheet. Nothing is blocked.',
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
          do: ['Press **Details**, then come back and press **Files**.'],
          see: [
            'Details opens the dapp’s page in a new tab.',
            'Files opens the explorer filtered to this dapp.',
          ],
        },
        {
          id: 'pane-pause',
          title: 'Pause and resume',
          covers: ['banner.paused', 'indicator.grey'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Press **Pause** in the banner, then **Write a shared text** on the page.',
            'Press **Resume** and write again.',
          ],
          see: [
            'Paused: the **dApp** label is grey, the banner says “Paused”, the write fails with `4100 disabled`.',
            'Resumed: it works with no sheet.',
          ],
        },
        {
          id: 'pane-summary',
          title: 'The summary',
          covers: ['pane.summary', 'pane.links'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          see: [
            'Added dapps, Safes, Files and their figures count only dapps outside the development realm.',
            'Updates pending, Paused and the Agent access line are there.',
            'Both page links open their page in a new tab.',
          ],
        },
        {
          id: 'pane-cap',
          title: 'Total dapp storage',
          covers: ['pane.cap'],
          do: ['Open **Settings** in the pane and change **Total dapp storage** to 16 GB, then back to 8 GB.'],
          see: ['The choices are 4, 8, 16 and 32 GB.', 'The Files line follows.'],
        },
        {
          id: 'pane-sections',
          title: 'The five sections',
          covers: ['pane.sections'],
          do: [
            'Collapse **Summary**, open **Settings**, then reload the window (View menu, Reload) and open the pane again.',
          ],
          see: [
            'Summary, Dapps, Session log, Settings and Developer settings, each with a header that folds it.',
            'At first Summary, Dapps and Session log are open and the other two closed; after the reload they stay as you left them.',
            'The **Development realm on** tag shows on the Developer settings header, folded or not.',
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
            'The section starts with **New session** and the time of your first unlock, then one row per thing that happened, oldest first with the newest in view.',
            'Each row names its type in a word and a colour: **Dapp** purple, **Change** beige, **Agent** blue, **Session** uncoloured.',
            'Each visit of a dapp is one row with its start, its end and its number of actions; it opens to the calls it made. The two writes of the same file are one line with ×2; the safe line names no key.',
            'Pausing ends the visit and resuming starts another. Each pause, resume and switch is a row.',
            '**View previous session logs** shows above it once an earlier session exists (after a restart).',
          ],
        },
        {
          id: 'log-page',
          title: 'The log page',
          covers: ['log.page', 'pane.links'],
          open: [{ label: 'freedom://dapps/log', url: 'freedom://dapps/log' }],
          do: [
            'Filter by a dapp, by type and by provider, then set the filters back to All.',
            'Press **Clear** and confirm.',
          ],
          see: [
            'Every session, newest first, each under its **New session** line and drawn as in the pane.',
            'The filters narrow the rows; a removed dapp’s rows stay, tagged “removed”.',
            'Clear asks first, then leaves one “Log cleared” row under the current session. It never asks for an unlock.',
          ],
        },
        {
          id: 'pane-list',
          title: 'The Dapps list',
          covers: ['pane.list'],
          open: [{ label: 'Files check', dapp: 'files' }],
          do: ['Click a row in the **Dapps** section.'],
          see: [
            'Every added dapp by name, with its icon; test dapps under **Development**.',
            'Files check, open in a tab, is outlined and named in purple; the others are not.',
            'The row opens that dapp’s details page in a new tab.',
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
          covers: ['indicator.hidden', 'banner.not-dapp'],
          open: [
            { label: 'No manifest', dapp: 'nomanifest' },
            { label: 'Old manifest', dapp: 'legacy' },
            { label: 'freedom://settings', url: 'freedom://settings' },
          ],
          see: ['No **dApp** label on any of them. The banner says “This site is not a dapp”.'],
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
          covers: ['launcher.tiles', 'explorer.dev', 'pane.links'],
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
          see: ['“No such dapp”, and the way back to all dapps.'],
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
            'Location “Swarm (dapp-reported)”.',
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
          do: ['Press the action, then **Write over the allowance**.', 'Press **Allow 1 GB**.'],
          see: [
            'The sheet names the file, the space it needs, the allowance and the cap, with four presets and **Not now**.',
            'The write goes through and the details page shows 1 GB.',
          ],
        },
        {
          id: 'storage-not-now',
          title: 'Not now',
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
            'Press the action, write, press **Not now**, write again.',
            'Reload, write, and close the sidebar with the prompt on it.',
          ],
          see: [
            '`4300 dapp_quota` both times; the second write asks nothing.',
            'Closing the sidebar counts as Not now.',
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
          covers: ['pane.identity'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: ['Press the action and look at the summary. Press **Unlock** there.'],
          see: [
            '“Identity locked”, and it goes away after the unlock.',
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
            'While locked: always allow off, revoke, pause, make private, delete.',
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
            'Before the unlock: the **dApp** label is grey with a dot, and the pane shows the unlock screen and nothing else: no banner, no list, no settings.',
            'Files and the details page show the same unlock screen and nothing else: no figures.',
            'The unlock prompt shows over the pane’s unlock screen; dismissed, the write fails with `4100 locked` and the unlock screen is still there.',
            'Unlocked, the write completes, the label turns purple, every surface opens, and the session log starts with **New session**.',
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
            'indicator.dot',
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
            'The notice: changed since you added it, the unsigned warning, both versions, both references.',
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
          do: ['Reload, **Review**, press **Decline**. Review again, tick one new row, **OK**.'],
          see: [
            'New access is listed unticked; dropped access is struck through.',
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
          ],
        },
        {
          id: 'update-missing',
          title: 'The manifest goes missing',
          covers: ['notice.missing', 'banner.missing', 'launcher.badges', 'details.pending'],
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
          do: ['Reload, **Review**, **OK**.'],
          see: [
            '“Manifest missing” in the banner, the notice and the tile.',
            'Calls fail with `4100 no_manifest`.',
          ],
        },
        {
          id: 'update-invalid',
          title: 'The manifest is invalid',
          covers: ['notice.invalid', 'banner.invalid', 'launcher.badges'],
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
            'Reload, **Review**. Then press the second action, reload and look at what is asked.',
          ],
          see: [
            '“Manifest invalid”, with the reasons listed in the notice.',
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
            '“This dapp’s contents have been changed by its author.” and “signed by the same key”.',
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
            'An ordinary notice that says the key rotated, endorsed by the previous key; the tag says “signed · key rotated”.',
          ],
        },
        {
          id: 'key-change',
          title: 'Another key',
          covers: ['notice.key-change', 'banner.key-change', 'launcher.badges', 'details.remove'],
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
            'Reload, look at the banner and the tile, **Review**, press **Remove**, then **Cancel** on the page that opens.',
            'Review again and press **Re-add**, then **Add**.',
          ],
          see: [
            '“Signing key changed”; every grant is withdrawn.',
            'Remove opens the details page with its confirm already up.',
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
            'The warning says signed to unsigned, with the unsigned line in the header.',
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
          see: ['The notice shows the old and the new `ipfs:` reference.'],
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
          covers: ['shipped.swarm-prompts'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Details of Prompt lab', details: 'prompts' },
          ],
          do: [
            'On the details page give it the four Swarm rows through **Request everything**, always allow off.',
            'Press **Publish**, **Create a feed**, **Write to the feed**, **Sign a chunk**, **Send a message**. Reject one of them.',
          ],
          see: [
            'Each prompt covers the sidebar with the **Dapps** tab active and names what is sent.',
            'A rejected one fails with 4001.',
          ],
        },
        {
          id: 'swarm-always',
          title: 'Always allow',
          needs: 'swarm',
          covers: ['shipped.swarm-prompts', 'details.rows'],
          open: [
            { label: 'Prompt lab', dapp: 'prompts' },
            { label: 'Details of Prompt lab', details: 'prompts' },
          ],
          act: [{ label: 'Lock the identity', action: 'lock' }],
          do: [
            'Turn always allow on for publish and feeds, publish and write to the feed.',
            'Lock and write to the feed.',
          ],
          see: [
            'No prompt, and the activity log says “always allow”.',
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
            'On the Wallet tab click the row “Publishing via Swarm”, then **Open dapp details**.',
          ],
          see: ['“Managed in Dapps” with the dapp’s name in place of the switches.'],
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
          covers: ['shipped.radicle-prompts'],
          act: [{ label: 'Restart Freedom', action: 'restart' }],
          open: [{ label: 'Radicle check', dapp: 'radicle' }],
          do: [
            '**Request capabilities**, **Add** with always allow off.',
            'Press **Run**, answering each prompt, then **Write one issue**.',
          ],
          see: [
            'Every prompt covers the sidebar with the **Dapps** tab active and names the repository or the issue.',
            'The issue prompt mentions Freedom Agent only when the Agent holds the tab.',
          ],
        },
        {
          id: 'radicle-user-seeded',
          title: 'A repository you seeded yourself',
          needs: 'radicle',
          covers: ['shipped.radicle-prompts'],
          open: [
            { label: 'The test repository', rad: true },
            { label: 'Radicle check', dapp: 'radicle' },
          ],
          do: [
            'Seed the repository with the button on Freedom’s own page.',
            'Press **Run** on Radicle check.',
          ],
          see: ['The unseed prompt says you seeded this yourself, even with always allow on.'],
        },
        {
          id: 'radicle-details',
          title: 'The Radicle section',
          needs: 'radicle',
          covers: ['details.radicle', 'details.remove'],
          open: [
            { label: 'Radicle check', dapp: 'radicle' },
            { label: 'Details of Radicle check', details: 'radicle' },
          ],
          do: [
            'After the run the repository is unseeded. Press **Seed the test repository** on the Prompt lab, or run again up to the unseed prompt and reject it.',
            'Look at that dapp’s details page and press **Remove dapp**, then **Cancel**.',
          ],
          see: [
            'The repository this dapp seeded, with **Unseed**.',
            'The remove confirm offers to stop seeding it, unticked.',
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
          covers: ['agent.held-tab', 'prompt.custody-safe-read', 'prompt.custody-write'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: [
            'Say “hold prompts”. Switch to the tab the Agent opened.',
            'Press **Read the value**: **Don’t allow**, then read again. Reload, read, **Allow**, read again.',
            'Press **Set a value**.',
          ],
          see: [
            'The read prompt says Freedom Agent is in control of this tab and may see what this dapp reads from its Safe.',
            'Refused: `4100 agent_custody`, and the next read does not ask. Allowed: the next read does not ask either.',
            'The write prompt shows the action and size, never the key or the value.',
          ],
        },
        {
          id: 'agent-files',
          title: 'Files on a tab the Agent holds',
          covers: ['prompt.custody-write'],
          open: [{ label: 'Prompt lab', dapp: 'prompts' }],
          do: ['In the same tab press every Files button.'],
          see: [
            'Each write asks and shows its content, type, mark and size; a rename shows both names.',
            'Don’t allow fails it with `4100 agent_custody`.',
          ],
        },
        {
          id: 'agent-swarm',
          title: 'Swarm and Radicle on a tab the Agent holds',
          needs: 'swarm',
          covers: ['shipped.swarm-prompts', 'shipped.radicle-prompts'],
          open: [{ label: 'Details of Prompt lab', details: 'prompts' }],
          do: [
            'Turn always allow on for publish, then **Publish** in the held tab and reject it.',
            'Open an issue from the held tab.',
          ],
          see: [
            'It asks in spite of always allow, and refusing it is `4100 agent_custody`.',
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
            'Off: the tag goes, the page has no `window.dapp`, test dapps stay listed.',
            'On asks for the unlock.',
          ],
        },
        {
          id: 'remove-dapp',
          title: 'Remove a dapp',
          covers: ['details.remove'],
          open: [
            { label: 'Details of Files check', details: 'files' },
            { label: 'freedom://files', url: 'freedom://files' },
          ],
          do: [
            'Press **Remove dapp**, **Export its data first…**, then **Remove** with the shared files kept.',
          ],
          see: [
            'The confirm names the bytes in its safe, private and shared files; removing shared files is unticked.',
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
          covers: [
            'pane.previous-identity',
            'details.previous-identity',
            'explorer.previous-identity',
          ],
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
            'Without an identity: dapps stay listed, calls fail with `4100 no_identity`, the pane offers **Create identity**.',
            'With the new one: “From a previous identity” in the Safe section and in the explorer, size and **Delete** only, and a line in the pane.',
            'With the first one back everything is readable again.',
          ],
        },
        {
          id: 'wipe-dev',
          title: 'Wipe dev data',
          covers: ['pane.developer'],
          open: [{ label: 'freedom://dapps', url: 'freedom://dapps' }],
          do: ['Press **Wipe dev data** in Developer settings and confirm.'],
          see: [
            'Every Development dapp and file is gone; the Swarm and IPFS ones stay.',
            'This guide keeps your answers.',
          ],
        },
      ],
    },
  ];

  return { SECTIONS, UI_INVENTORY };
});
