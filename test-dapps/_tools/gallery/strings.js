// The message catalogue of the dApps surfaces: every string the code of these
// surfaces can put on screen that is not the registry's (build.js reads those
// from src/main/dapps/registry.json itself).
//
//   id       a name for the string, stable across runs
//   text     the string; {braces} hold what the code fills in; a word between
//            backticks is drawn as code
//   source   the file the text is written in. The build looks the text up
//            there, so an entry cannot outlive its string (composed: the code
//            joins the text from parts, so it is not in the file in one piece)
//   when     the condition under which it shows
//   pattern  how to recognise it on a page, where the text is all {braces}
//   surface, where   for a string no state shows: the surface, and the
//            data-test and kind of the place it is drawn
//
// build.js fails when a saved page shows words that are neither here, in the
// registry, nor among the gallery's own (FIXTURE): add the string here.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { STATES, ACTION_LABELS } = require('../../../src/main/dapps/dapp-state');
const PAGES = require('./strings-pages');

const UI = 'src/renderer/lib/dapps-ui.js';
const SHEET = 'src/renderer/lib/dapps-sheet.js';
const NOTES = 'src/renderer/lib/dapps-notes.js';
const PERCALL = 'src/renderer/lib/dapps-percall.js';
const HTML = 'src/renderer/index.html';
const CORE = 'src/main/dapps/core.js';
const STATE = 'src/main/dapps/dapp-state.js';
const RELEASES = 'src/main/dapps/host-releases.js';
const VALIDATOR = 'src/main/dapps/manifest-validator.js';

const s = (id, text, source, when, more = {}) => ({ id, text, source, when, ...more });
const at = (test, as = 'text') => ({ test, as });

// -- the state of a tab (SPEC §10.1) ------------------------------------------

const LABELS = STATES.map((row) => row.label);
const anyLabel = LABELS.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

const stateStrings = [];
for (const row of STATES) {
  stateStrings.push(
    s(
      `state.${row.id}.label`,
      row.label,
      STATE,
      `a tab in the state ${row.id}: the banner’s label, and the tooltip and accessible name of the label in the address bar. For an added dApp in that state: after its key in the tooltip of its row in the pane’s list, after its name in the row’s accessible name, and as the accessible name of the row’s dot; on freedom://dapps, the tooltip and accessible name of the dot on its tile’s icon and on the icon at the head of its details page`
    )
  );
  // update-freedom's line is host-releases.js's, in three forms: below.
  const helper =
    row.id === 'update-freedom' ? null : row.helper({ unavailableProvider: '{provider}' });
  if (helper)
    stateStrings.push(
      s(`state.${row.id}.helper`, helper, STATE, `the banner’s second line in the state ${row.id}`)
    );
}
for (const [action, label] of Object.entries(ACTION_LABELS))
  stateStrings.push(
    s(
      `state.action.${action}`,
      label,
      STATE,
      `the tooltip and accessible name of the banner’s button (an arrow) in the state${STATES.filter((r) => r.action === action).length > 1 ? 's' : ''} ${STATES.filter(
        (r) => r.action === action
      )
        .map((r) => r.id)
        .join(', ')}`
    )
  );

// -- the lines of a manifest that does not validate (SPEC §4) ------------------

function validatorStrings() {
  const file = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', VALIDATOR), 'utf8');
  const NAMES = {
    where: 'path',
    k: 'field',
    provider: 'provider',
    max: 'max',
    item: 'item',
    'LIMITS.capabilities': 'limit',
    cap: 'bytes',
  };
  const out = new Map();
  for (const m of file.matchAll(/errors(?:\.push\(|: \[)\s*(`[^`]*`|'[^']*')/g)) {
    const text = m[1].slice(1, -1).replace(/\$\{([^}]+)\}/g, (all, expr) => {
      if (!NAMES[expr])
        throw new Error(
          `strings.js: ${VALIDATOR} fills an error with ${expr}; name it in validatorStrings`
        );
      return `{${NAMES[expr]}}`;
    });
    const id = `manifest-error.${text
      .replace(/\{[a-z]+\}/g, 'x')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase()}`;
    if (!out.has(id))
      out.set(
        id,
        s(
          id,
          text,
          VALIDATOR,
          'a line under Validation errors on the Update failed notice, when the new build’s manifest breaks this rule',
          {
            composed: true,
            surface: ['sheet-update-failed'],
            where: [at('dapp-notice-errors')],
          }
        )
      );
  }
  return [...out.values()];
}

// -- the rest, by where the text is written ------------------------------------

const UNLOCK_REASONS = [
  [
    'developer-setting',
    'Turn on the developer setting',
    UI,
    'Development realm is switched on in the pane',
  ],
  [
    'approve-update',
    'Approve the update',
    CORE,
    'OK on an update notice, or Re-add… on Signing key changed',
  ],
  ['resume-dapp', 'Resume the dApp', CORE, 'Resume, in the banner or on the details page'],
  [
    'resume-capability',
    'Resume a capability',
    CORE,
    'a paused permission is resumed on the details page',
  ],
  ['auto-approve', 'Turn on Auto-approve', CORE, 'Auto-approve is switched on on the details page'],
  ['permission', 'Turn on a permission', CORE, 'a permission is switched on on the details page'],
  ['copy-safe-value', 'Copy a safe value', CORE, 'a Safe value is copied on the details page'],
  ['export-safe', 'Export a safe', CORE, 'a Safe is exported on the details page'],
  [
    'agent-access',
    'Freedom Agent shared access',
    CORE,
    'Agent can read shared files or Agent can add shared files is switched on',
  ],
  [
    'copy-to-shared',
    'Copy a file to Shared',
    CORE,
    'Copy to Shared on a dApp’s private file, or on a previous build’s file, on freedom://files',
  ],
  ['raise-pool', 'Raise total dApp storage', CORE, 'Total dApp storage is set to a larger figure'],
  [
    'raise-allowance',
    'Raise the storage allowance',
    CORE,
    'a dApp’s storage allowance is raised on its details page',
  ],
  [
    'open-files',
    'Open your dApp files',
    'src/renderer/pages/scripts/files.js',
    'Unlock on the locked screen of freedom://files',
  ],
  ...PAGES.UNLOCK_REASONS,
].map(([id, text, source, what]) =>
  s(
    `unlock.reason.${id}`,
    text,
    source,
    `the line under “Unlock your identity” on the unlock prompt, when the identity is locked and ${what}`,
    {
      surface: ['unlock'],
      where: [at('dapp-unlock-for')],
    }
  )
);

const STRINGS = [
  ...stateStrings,
  s(
    'state.update-freedom.helper',
    'Requires Freedom BrowserSpec v{version}.',
    RELEASES,
    'the banner’s second line in the state update-freedom, and a line of the warning box on a sheet or notice of such a dApp: the specification the manifest asks for, when Freedom has no release to name for it'
  ),
  s(
    'state.update-freedom.helper.release',
    'Requires Freedom Browser v{release}^',
    RELEASES,
    'in place of state.update-freedom.helper, when Freedom knows the release that has the specification the manifest asks for',
    {
      surface: ['pane', 'sheet-consent', 'sheet-update'],
      where: [at('dapps-banner-help'), at('dapp-sheet-warnings')],
    }
  ),
  s(
    'state.update-freedom.helper.unknown',
    'Requires a newer Freedom.',
    RELEASES,
    'in place of state.update-freedom.helper, when the figure the manifest gives is not a specification’s number',
    {
      surface: ['pane', 'sheet-consent', 'sheet-update'],
      where: [at('dapps-banner-help'), at('dapp-sheet-warnings')],
    }
  ),

  // The label in the address bar.
  s(
    'indicator.label',
    'dApp',
    HTML,
    'the label in the address bar of every dApp tab, in the colour of the tab’s state; on a narrow window the letter d alone'
  ),

  // The pane: tab, screens, banner.
  s(
    'pane.tab',
    'dApps',
    HTML,
    'the sidebar’s tab that opens the pane; also the header of the pane’s list section'
  ),
  s(
    'pane.identity.title',
    'Identity needed',
    HTML,
    'the pane while no identity exists: the title of the screen that stands in place of everything else'
  ),
  s('pane.identity.text', 'Create an identity to use dApps', HTML, 'under pane.identity.title'),
  s('pane.identity.create', 'Create identity', HTML, 'the button of the create identity screen'),
  s('pane.identity.import', 'Import a recovery phrase', HTML, 'the link under that button'),
  s(
    'pane.unlock.title',
    'Locked',
    HTML,
    'the pane before the first unlock of a session: the title of the screen that stands in place of everything else'
  ),
  s('pane.unlock.text', 'Unlock your identity to use dApps', HTML, 'under pane.unlock.title'),
  s('pane.unlock.button', 'Unlock', HTML, 'the button of the unlock screen'),
  s('pane.banner.name', 'This tab', HTML, 'the accessible name of the banner'),
  s(
    'pane.banner.details',
    'Details',
    HTML,
    'tooltip and accessible name of the banner’s first button, on a dApp tab'
  ),
  s(
    'pane.banner.pause',
    'Pause',
    UI,
    'tooltip and accessible name of the banner’s second button, while the dApp is not paused (and before it is added, when the button is disabled)'
  ),
  s(
    'pane.banner.resume',
    'Resume',
    UI,
    'tooltip and accessible name of the banner’s second button, while the dApp is paused'
  ),
  s(
    'pane.banner.files',
    'Files',
    HTML,
    'tooltip and accessible name of the banner’s third button, on a dApp tab'
  ),
  s(
    'author-words',
    "The dApp's own words",
    SHEET,
    'the tooltip of text the dApp’s author wrote: its name in the banner and in a sheet’s header, its description, the reason under a permission, a release note. Written with a straight apostrophe everywhere but on the release note, which has a curly one'
  ),
  s(
    'tag.dev',
    'DEV',
    UI,
    'the tag after the name of a dev: dApp (banner, list row, a sheet’s header), and on the header of Developer settings while the development realm is on'
  ),

  // Summary.
  s('pane.summary.header', 'Summary', HTML, 'the header of the pane’s first section'),
  s('pane.summary.added', 'Added dApps', HTML, 'the label of the first figure'),
  s('pane.summary.added.tooltip', 'Open freedom://dapps', HTML, 'the tooltip of the first figure'),
  s('pane.summary.safe', 'Safe storage', HTML, 'the label of the second figure'),
  s('pane.summary.files', 'Files storage', HTML, 'the label of the third figure'),
  s('pane.summary.files.tooltip', 'Open freedom://files', HTML, 'the tooltip of the third figure'),
  s('pane.summary.files.cap', 'of {size}', UI, 'after the third figure: the total dApp storage', {
    composed: true,
  }),

  // The list.
  s('pane.list.empty', 'No dApps added yet', UI, 'the list section while no dApp is added'),
  s(
    'pane.list.row.tooltip',
    '{key}: {state}',
    UI,
    'the tooltip of a row of the list whose dApp has a state to show; the key alone otherwise',
    {
      composed: true,
      pattern: new RegExp(`^\\S+: (${anyLabel})$`),
    }
  ),
  s(
    'pane.list.row.name',
    '{name}, {state}',
    UI,
    'the accessible name of a row of the list whose dApp has a state to show; the name alone otherwise',
    {
      composed: true,
      pattern: new RegExp(`^.+, (${anyLabel})$`),
    }
  ),

  // The log (its rows come with log/).
  s(
    'pane.log.header',
    'Activity log',
    HTML,
    'the header of the pane’s third section, and the accessible name of the box under it'
  ),
  s(
    'pane.log.earlier',
    '› view previous session logs',
    HTML,
    'the first line of the log, when an earlier session is kept'
  ),

  // Settings.
  s('pane.settings.header', 'Settings', HTML, 'the header of the pane’s fourth section'),
  s(
    'pane.settings.agent-read',
    'Agent can read shared files',
    HTML,
    'the first row of Settings, and the accessible name of its switch'
  ),
  s(
    'pane.settings.agent-read.info-name',
    'About Freedom Agent and shared files',
    HTML,
    'the accessible name of that row’s (i)'
  ),
  s(
    'pane.settings.agent-read.info',
    'If allowed, Freedom Agent can list and read all dApp files marked `shared`. It can never directly access a dApp’s private files or Safe. Whatever actions it performs are recorded in the activity log.',
    HTML,
    'under the row, once its (i) is clicked'
  ),
  s(
    'pane.settings.agent-add',
    'Agent can add shared files',
    HTML,
    'the second row of Settings, and the accessible name of its switch'
  ),
  s(
    'pane.settings.agent-add.info-name',
    'About files Freedom Agent adds',
    HTML,
    'the accessible name of that row’s (i)'
  ),
  s(
    'pane.settings.agent-add.info',
    'Files added by the agent are given the `agent` author tag, and can be managed on the freedom://files page.',
    HTML,
    'under the row, once its (i) is clicked; freedom://files is a link that opens the page',
    { composed: true }
  ),
  s(
    'pane.settings.storage',
    'Total dApp storage',
    HTML,
    'the third row of Settings, beside the list of figures'
  ),
  s(
    'pane.settings.storage.custom',
    '{size} (custom)',
    UI,
    'an option of that list, when the figure in force is none of 4 GB, 8 GB, 16 GB and 32 GB',
    {
      surface: ['pane'],
      where: [at('dapps-pool-cap')],
    }
  ),
  s('pane.settings.dismissed', 'Dismissed messages', HTML, 'the fourth row of Settings'),
  s('pane.settings.dismissed.restore', 'Restore', HTML, 'the button of that row'),
  s(
    'pane.settings.dismissed.restored',
    'Restored',
    UI,
    'that button for 1.2 seconds after a click',
    { surface: ['pane'], where: [at('dapps-restore-notes')] }
  ),

  // Developer settings.
  s('pane.dev.header', 'Developer settings', HTML, 'the header of the pane’s fifth section'),
  s(
    'pane.dev.on',
    'The development realm is on',
    HTML,
    'the tooltip of the DEV tag on that header'
  ),
  s(
    'pane.dev.realm',
    'Development realm',
    HTML,
    'the row of Developer settings, and the accessible name of its switch'
  ),
  s(
    'pane.dev.realm.info-name',
    'About the development realm',
    HTML,
    'the accessible name of that row’s (i)'
  ),
  s(
    'pane.dev.realm.info',
    'Admits `http://<label>.localhost:<port>` pages as dApps, keyed `dev:<label>:<port>`, with their own data.',
    HTML,
    'under the row, once its (i) is clicked'
  ),
  s(
    'pane.dev.figures.one',
    '{count} dev dApp · {size}',
    UI,
    'the second row of Developer settings while the realm is on, with one dev: dApp',
    { composed: true }
  ),
  s(
    'pane.dev.figures.many',
    '{count} dev dApps · {size}',
    UI,
    'the same row with no dev: dApp, or with several',
    { composed: true }
  ),
  s('pane.dev.wipe', 'Wipe dev data', HTML, 'the button of that row'),
  s(
    'pane.dev.wipe.confirm',
    'Wipe every development-realm dApp, its grants and its files?',
    UI,
    'the system’s confirmation after Wipe dev data',
    {
      surface: ['pane'],
      where: [at('dapps-wipe-dev', 'confirm')],
    }
  ),

  // Every sheet, notice and prompt: header and foot.
  s(
    'sheet.back',
    'Back',
    'src/renderer/lib/subscreen-header.js',
    'the button at the top left of every sheet, notice and prompt'
  ),
  s(
    'sheet.copy-key.name',
    'Copy key',
    HTML,
    'the accessible name of the copy button after the dApp’s key in the header'
  ),
  s('sheet.copy-key.tooltip', 'Copy the full key', UI, 'the tooltip of that button'),
  s('copied', 'Copied', UI, 'the tooltip of any copy button for one second after a click', {
    surface: [
      'sheet-consent',
      'sheet-update',
      'sheet-update-failed',
      'sheet-key-change',
      'sheet-remove',
      'prompt-per-call',
      'prompt-custody',
      'prompt-storage',
    ],
    where: [
      at('dapp-sheet-copy', 'tooltip'),
      at('dapp-notice-build-copy', 'tooltip'),
      at('dapp-notice-build-was-copy', 'tooltip'),
      at('dapp-percall-copy', 'tooltip'),
    ],
  }),
  s(
    'sheet.tag.version',
    'v{version}',
    UI,
    'the first tag under the key in the header, for a dApp whose manifest has a version',
    { composed: true, pattern: /^v\d\S*$/, in: ['dapp-sheet-version'] }
  ),
  s('sheet.tag.signed', 'signed', UI, 'the second tag in the header, for a signed dApp'),
  s(
    'sheet.tag.unsigned',
    'unsigned',
    UI,
    'the second tag in the header, for a dApp that is not signed, and on Signing key changed'
  ),
  s(
    'info.glyph',
    'i',
    SHEET,
    'the letter in every (i) button; the button’s accessible name says what it opens',
    { composed: true }
  ),
  s('note.dismiss', 'Dismiss', NOTES, 'the tooltip of the X on a standing note'),
  s('note.dismiss.name', 'Dismiss this message', NOTES, 'the accessible name of that X'),
  s(
    'note.permissions-settings',
    'You can update permissions at any time in this dApp’s settings.',
    UI,
    'the standing note at the foot of Add dApp, Permissions update and the update notice, until it is dismissed'
  ),
  s(
    'warning.unsigned',
    'This dApp is not signed by its author.',
    UI,
    'the warning box of Add dApp, Permissions update and the update notice, for a dApp that is not signed'
  ),

  // Add dApp and Permissions update.
  s('consent.title.first', 'Add dApp', UI, 'the title of the first consent sheet of a dApp'),
  s('consent.title.later', 'Permissions update', UI, 'the title of a later consent sheet'),
  s(
    'consent.sub.later',
    'is requesting additional permissions',
    UI,
    'the line under the header of a later consent sheet, drawn with “…” after it'
  ),
  s(
    'consent.heading.existing',
    'Existing permissions',
    UI,
    'the heading over the permissions the dApp holds, on a later consent sheet'
  ),
  s(
    'consent.heading.requested',
    'Requested permissions',
    UI,
    'the heading over the permissions asked for, on a consent sheet and on the update notice'
  ),
  s('consent.tag.new', 'new', UI, 'the tag after Requested permissions on a later consent sheet'),
  s(
    'consent.row.info-name',
    'About this permission',
    SHEET,
    'the accessible name of a permission row’s (i)'
  ),
  s(
    'consent.row.switch-name',
    'Grant: {permission}',
    SHEET,
    'the accessible name of a permission row’s switch',
    { composed: true }
  ),
  s(
    'consent.row.scope',
    '{permission} (wider scope: {asked}; now {held})',
    SHEET,
    'a permission row that asks for a wider scope than is held',
    {
      composed: true,
      surface: ['sheet-consent', 'sheet-update'],
      where: [at('dapp-sheet-row')],
    }
  ),
  s(
    'consent.scope.types',
    'types {list}',
    SHEET,
    'a scope in words, inside consent.row.scope: its types',
    { composed: true, surface: ['sheet-consent', 'sheet-update'], where: [at('dapp-sheet-row')] }
  ),
  s(
    'consent.scope.authors',
    'from {list}',
    SHEET,
    'a scope in words: its authors; after the types and “; ” when it has both',
    { composed: true, surface: ['sheet-consent', 'sheet-update'], where: [at('dapp-sheet-row')] }
  ),
  s(
    'consent.scope.everything',
    'everything',
    SHEET,
    'a scope in words, when it has neither types nor authors',
    { surface: ['sheet-consent', 'sheet-update'], where: [at('dapp-sheet-row')] }
  ),
  s(
    'consent.provider.experimental',
    '{provider} · experimental',
    SHEET,
    'a permission row’s provider tag, for a provider the registry does not mark stable',
    {
      composed: true,
      surface: ['sheet-consent', 'sheet-update'],
      where: [at('dapp-sheet-row')],
    }
  ),
  s(
    'consent.provider.other',
    'Other',
    CORE,
    'the provider tag of a permission whose provider this Freedom does not have; the row then shows the manifest’s capability name as code'
  ),
  s(
    'consent.provider.other.info',
    'The installed version of Freedom does not support the `{provider}` provider. As a result, this dApp may not work as intended.',
    CORE,
    'under such a row, once its (i) is clicked'
  ),
  s(
    'consent.decline',
    'Decline',
    UI,
    'the left button of a consent sheet and of the update notice'
  ),
  s('consent.add', 'Add', UI, 'the right button of a consent sheet'),

  // The update notice.
  s('update.title', 'Update', UI, 'the title of the update notice'),
  s(
    'update.sub',
    'was updated',
    UI,
    'the line under the header of the update notice, drawn with “…” after it'
  ),
  s(
    'notice.row.action',
    'Action',
    UI,
    'the label of the first row of the table on an update notice, Update failed, Signing key changed and Remove dApp'
  ),
  s(
    'update.action',
    'Update dApp',
    UI,
    'the Action of the update notice and of Signing key changed'
  ),
  s('notice.row.version', 'Version', UI, 'the label of the second row of that table'),
  s(
    'notice.version',
    '{from} → {to}',
    UI,
    'the value of Version: the version added and the new build’s. “?” stands for an added version that is not known, “unknown” for a new one',
    {
      composed: true,
      pattern: /^[\d?][\w.+-]* → [\w.+-]+$/,
      in: ['dapp-notice-version'],
    }
  ),
  s(
    'notice.version.unknown',
    'unknown',
    UI,
    'in the value of Version, a new build with no version (always, on Update failed); and the Build row’s value when the new build has no reference',
    {
      surface: ['sheet-update', 'sheet-update-failed', 'sheet-key-change'],
      where: [at('dapp-notice-version'), at('dapp-notice-facts')],
    }
  ),
  s('notice.row.signing', 'Signing', UI, 'the label of the third row of that table'),
  s(
    'update.signing.same',
    'Same key',
    UI,
    'the value of Signing on the update notice, with a green check: signed by the key the dApp was added with'
  ),
  s(
    'update.signing.rotated',
    'New key, signed',
    UI,
    'the value of Signing on the update notice, with a green check: signed by a new key the previous key endorsed'
  ),
  s(
    'update.signing.none',
    'Not signed',
    UI,
    'the value of Signing on the update notice of a dApp that is not signed'
  ),
  s(
    'notice.row.build',
    'Build',
    UI,
    'the label of the row that names the new build, for a dApp served from a content reference'
  ),
  s('notice.build.info-name', 'About the build', UI, 'the accessible name of the Build row’s (i)'),
  s(
    'notice.build.copy',
    'Copy build',
    UI,
    'tooltip and accessible name of the copy button after the new build’s reference'
  ),
  s(
    'notice.build.was',
    'Prev. build: `{reference}`',
    UI,
    'under the Build row, once its (i) is clicked: the previous build',
    { composed: true }
  ),
  s(
    'notice.build.was.copy',
    'Copy previous build',
    UI,
    'tooltip and accessible name of the copy button after the previous build’s reference'
  ),
  s(
    'update.row.auto-approve',
    'Auto-approve',
    UI,
    'the label of a row of the table: on the update notice when the new build changes the scope of a permission that had Auto-approve on; always on Update failed'
  ),
  s('update.auto-approve.off', 'turned off', UI, 'the value of that row on the update notice', {
    surface: ['sheet-update'],
    where: [at('dapp-notice-facts')],
  }),
  s(
    'update.heading.relinquished',
    'Relinquished permissions',
    UI,
    'the heading over the permissions the new build no longer asks for, each struck through'
  ),
  s('update.ok', 'OK', UI, 'the right button of the update notice and of Update failed'),
  s(
    'release-note.label',
    'Release notes',
    UI,
    'the label of the last row of the facts on the update notice, when the new build has a release note that is new; the note is drawn under it, in the same row. Signing key changed shows no release note'
  ),
  s(
    'release-note.more-from.author',
    'More from the author',
    CORE,
    'the link at the bottom of the row Release notes on the update notice, when the note has an address Freedom opens (SPEC §4.2); its tooltip is the address. A note whose address Freedom does not open has no link, and the address is not written.'
  ),

  // Update failed.
  s(
    'failed.title',
    'Update failed',
    UI,
    'the title of the notice for a new build that cannot be read'
  ),
  s(
    'failed.sub',
    'has an update that can’t be read',
    UI,
    'the line under the header of that notice, drawn with “…” after it'
  ),
  s(
    'failed.warning.missing',
    'This dApp was updated, but the new build has no manifest. The dApp is blocked until its author publishes a valid build.',
    UI,
    'the red box of Update failed, when the new build serves no manifest',
    { composed: true }
  ),
  s(
    'failed.warning.invalid',
    'This dApp was updated, but the new build’s manifest is invalid. The dApp is blocked until its author publishes a valid build.',
    UI,
    'the red box of Update failed, when the new build’s manifest does not validate',
    { composed: true }
  ),
  s('failed.action', 'Update dApp (failed)', UI, 'the Action of Update failed'),
  s(
    'failed.row.permissions',
    'Permissions',
    UI,
    'the label of a row of the table on Update failed'
  ),
  s('failed.permissions', 'Paused', UI, 'the value of that row'),
  s('failed.auto-approve', 'Revoked', UI, 'the value of Auto-approve on Update failed'),
  s(
    'failed.heading.errors',
    'Validation errors',
    UI,
    'the heading over the validator’s lines, when the manifest does not validate'
  ),
  s(
    'failed.settings',
    'Settings',
    UI,
    'the left button of Update failed, with an arrow: it opens the dApp’s details page'
  ),

  // Signing key changed.
  s(
    'key-change.title',
    'Signing key changed',
    UI,
    'the title of the notice for a build signed by a key the previous key did not endorse, or no longer signed, or newly signed'
  ),
  s(
    'key-change.sub',
    'is signed by a new key',
    UI,
    'the line under the header of that notice, drawn with “…” after it'
  ),
  s(
    'key-change.warning',
    'This dApp’s latest build is signed by a different key. This new build will have no access to the previous build’s data.',
    UI,
    'the red box of Signing key changed'
  ),
  s(
    'key-change.signing',
    'New key, un-signed',
    UI,
    'the value of Signing on Signing key changed, with a red cross'
  ),
  s(
    'key-change.heading.revoked',
    'Revoked permissions',
    UI,
    'the heading over the permissions the dApp held, each struck through'
  ),
  s(
    'key-change.remove',
    'Remove…',
    UI,
    'the left button of Signing key changed; Remove dApp follows'
  ),
  s(
    'key-change.readd',
    'Re-add…',
    UI,
    'the right button of Signing key changed; the new build’s Add dApp follows'
  ),
  s(
    'key-change.readd.refused',
    'Couldn’t set the old data aside. Free some disk space and try again.',
    UI,
    'a red box under the buttons after Re-add…, when the previous build’s data cannot be moved aside',
    {
      surface: ['sheet-key-change'],
      where: [at('dapp-readd-refused')],
    }
  ),

  // Remove dApp.
  s('remove.title', 'Remove dApp', UI, 'the title of the sheet that asks before a dApp is removed'),
  s('remove.action', 'Delete dApp & data', SHEET, 'the Action of Remove dApp'),
  s(
    'remove.info-name',
    'About this action',
    SHEET,
    'the accessible name of the Action’s (i) on Remove dApp'
  ),
  s(
    'remove.info',
    'Private files and Safe entries are deleted by default; choose what else to delete from below.',
    SHEET,
    'under the Action of Remove dApp, once its (i) is clicked'
  ),
  s('remove.unit.key.one', '{count} key', CORE, 'the Safe row of Remove dApp, for one key', {
    composed: true,
    surface: ['sheet-remove'],
    where: [at('dapp-remove-table')],
  }),
  s(
    'remove.unit.key.many',
    '{count} keys',
    CORE,
    'the Safe row of Remove dApp, for none or several',
    { composed: true }
  ),
  s(
    'remove.unit.private.one',
    '{count} private file',
    CORE,
    'the first Files row of Remove dApp, for one file',
    { composed: true }
  ),
  s(
    'remove.unit.private.many',
    '{count} private files',
    CORE,
    'the first Files row of Remove dApp, for none or several',
    { composed: true }
  ),
  s(
    'remove.unit.shared.one',
    '{count} shared file',
    CORE,
    'the row of Remove dApp for the dApp’s shared files (shown when it has any), for one file',
    { composed: true, surface: ['sheet-remove'], where: [at('dapp-remove-table')] }
  ),
  s('remove.unit.shared.many', '{count} shared files', CORE, 'the same row for several', {
    composed: true,
  }),
  s(
    'remove.unit.seeds.one',
    '{count} seeded repo',
    CORE,
    'the Radicle row of Remove dApp (shown when the dApp seeded a repository), for one',
    { composed: true, surface: ['sheet-remove'], where: [at('dapp-remove-table')] }
  ),
  s('remove.unit.seeds.many', '{count} seeded repos', CORE, 'the same row for several', {
    composed: true,
  }),
  s(
    'remove.previous-build',
    'Previous build',
    CORE,
    'a row of Remove dApp: the data set aside when the dApp was re-added after a key change',
    { surface: ['sheet-remove'], where: [at('dapp-remove-table')] }
  ),
  s(
    'remove.previous-identity',
    'Previous identity',
    CORE,
    'a row of Remove dApp: a Safe kept from an identity that was replaced',
    { surface: ['sheet-remove'], where: [at('dapp-remove-table')] }
  ),
  s(
    'remove.locked',
    'Always deleted with the dApp',
    SHEET,
    'the tooltip of a ticked, locked checkbox on Remove dApp'
  ),
  s(
    'remove.warning',
    'Deleted data cannot be recovered. Make sure to export any important data from this dApp’s details page before continuing.',
    UI,
    'the amber box of Remove dApp'
  ),
  s('remove.cancel', 'Cancel', UI, 'the left button of Remove dApp and of the unlock prompt'),
  s('remove.remove', 'Remove', UI, 'the right button of Remove dApp, in red'),

  // Prompts for a call (their titles, lines, actions and notes are the registry’s).
  s(
    'prompt.action.info-name',
    'About this action',
    UI,
    'the accessible name of the Action’s (i) on a per-call prompt'
  ),
  s(
    'prompt.auto-approve.info-name',
    'About auto-approve',
    UI,
    'the accessible name of the (i) on the Auto-approve row of a prompt'
  ),
  s(
    'prompt.custody.info-name',
    'What this prompt shows',
    UI,
    'the accessible name of the Action’s (i) on a write prompt of a tab Freedom Agent holds'
  ),
  s(
    'prompt.custody.read.info-name',
    'How long the answer holds',
    UI,
    'the accessible name of the Action’s (i) on the Safe read prompt of a tab Freedom Agent holds'
  ),
  s(
    'prompt.custody.mark-change',
    '`{from}` → `{to}`',
    UI,
    'the value of Visibility on a prompt that changes a file’s mark',
    { composed: true, pattern: /^(shared|private) → (shared|private)$/ }
  ),
  s(
    'prompt.custody.mark.shared',
    '`shared`',
    UI,
    'the value of Visibility on a file prompt of a tab Freedom Agent holds, when the call marks the file shared',
    { composed: true, in: ['dapp-custody-write'] }
  ),
  s(
    'prompt.custody.mark.private',
    '`private`',
    UI,
    'the value of Visibility on such a prompt, when the call marks the file private',
    { composed: true, in: ['dapp-custody-write'] }
  ),
  s(
    'prompt.custody.publication',
    '{provider}: {reference}',
    CORE,
    'the value of Publication on the prompt that records where a file was published',
    { composed: true, pattern: /^[a-z]+: [0-9a-f]{64}$/ }
  ),
  s(
    'prompt.storage.info-name',
    'About total storage',
    UI,
    'the accessible name of the (i) after the heading of the storage prompt'
  ),
  s(
    'prompt.storage.range-name',
    'Storage allowance',
    SHEET,
    'the accessible name of the slider of the storage prompt'
  ),
  s(
    'prompt.fact.copy',
    'Copy the {label}',
    UI,
    'tooltip and accessible name of the copy button after a long hexadecimal value of a per-call prompt; {label} is the row’s label in lower case',
    { composed: true }
  ),
  s(
    'prompt.fact.type-unknown',
    'unknown',
    PERCALL,
    'the value of Type on the prompt for swarm_publishData, when the call gives no content type'
  ),
  s(
    'prompt.fact.files.one',
    '{count} file',
    PERCALL,
    'the value of Files on the prompt for swarm_publishFiles, for one file',
    { composed: true, surface: ['prompt-per-call'], where: [at('dapp-percall-facts')] }
  ),
  s(
    'prompt.fact.files.many',
    '{count} files',
    PERCALL,
    'the value of Files on the prompt for swarm_publishFiles, for none or several',
    { composed: true }
  ),
  s(
    'prompt.fact.paths.more',
    '{paths} …and {count} more',
    PERCALL,
    'the value of Paths on that prompt when the call has more than three files: the first three paths, then the count of the rest',
    { composed: true }
  ),
  s(
    'prompt.fact.type-chunk',
    'Swarm chunk',
    PERCALL,
    'the value of Type on the prompt for swarm_publishChunk'
  ),
  s(
    'prompt.content.unreadable',
    '(unreadable parameters)',
    PERCALL,
    'the content block of the prompt for a Radicle write with no entry of its own, when its parameters cannot be written as JSON',
    {
      surface: ['prompt-per-call'],
      where: [at('dapp-percall-content')],
    }
  ),

  // The unlock prompt.
  s('unlock.title', 'Unlock', UI, 'the title of the unlock prompt, and its right button'),
  s('unlock.heading', 'Unlock your identity', UI, 'the heading of the unlock prompt'),
  s(
    'unlock.for',
    'for {key}',
    UI,
    'under the heading, when a dApp’s call asked for the unlock: the dApp’s key, cut in the middle when long',
    { composed: true }
  ),
  ...UNLOCK_REASONS,
  s(
    'unlock.touch-id',
    'Unlock with Touch ID',
    UI,
    'the wide button of the unlock prompt, where the device has Touch ID and it is set up for the vault'
  ),
  s('unlock.or', 'or', UI, 'between that button and the password field', { composed: true }),
  s('unlock.password', 'Password', UI, 'the placeholder and accessible name of the password field'),
  s(
    'unlock.error.password',
    'Incorrect password',
    UI,
    'the red line under the field after a wrong password',
    { surface: ['unlock'], where: [at('dapp-unlock-error')] }
  ),
  s(
    'unlock.error.no-vault',
    'No vault found. Create one first.',
    'src/main/identity/vault.js',
    'the red line when the vault’s file is gone (the vault’s own words)',
    { surface: ['unlock'], where: [at('dapp-unlock-error')] }
  ),
  s(
    'unlock.error.other',
    'Failed to unlock',
    UI,
    'the red line when the unlock fails with no words of its own',
    { surface: ['unlock'], where: [at('dapp-unlock-error')] }
  ),
  s(
    'unlock.error.touch-id',
    'Touch ID failed',
    UI,
    'the red line when Touch ID fails with no words of its own; the system’s words otherwise',
    { surface: ['unlock'], where: [at('dapp-unlock-error')] }
  ),

  // What the code works out, with no words of its own but a unit or a mark.
  s(
    'format.size',
    '{figure} {unit}',
    SHEET,
    'a size: B, KB, MB, GB or TB, in powers of 1024. On a sheet, a notice or a prompt a whole figure is bare and any other has one decimal below ten and none above (“4.6 KB”, “182 KB”); the pane’s figures keep up to two decimals (“1.76 KB”)',
    {
      composed: true,
      pattern: /^\d+(\.\d+)? (B|KB|MB|GB|TB)$/,
    }
  ),
  s(
    'format.time',
    '{day} {month} {year} {hours}:{minutes}',
    'src/renderer/pages/scripts/dapp-log-view.js',
    'a date and time, on every surface and in every tooltip: the day, the month’s first three letters, the year and the 24-hour clock (“2 Nov 2026 09:30”), the same on every computer whatever the system’s language. Where the day is plain from the place the time stands alone (“09:33”, `log.row.time`); a line of another day than its session’s has the day and month before the time (“2 Nov, 09:33”); a date alone is the day and month, with the year once it is another year’s (“2 Nov”, `files.added`)',
    {
      composed: true,
      pattern: /^\d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}$/,
      surface: ['pane', 'details', 'files', 'log'],
      where: [{ as: 'text' }, { as: 'tooltip' }],
    }
  ),
  s(
    'format.key',
    '{start}…{end}',
    UI,
    'a key longer than 42 characters: its first 24 and its last 12, whole in the tooltip',
    {
      composed: true,
      pattern: /^\S{24}…\S{12}$/,
      surface: ['pane', 'sheet-consent'],
      where: [at('dapps-banner'), at('dapp-sheet-key')],
    }
  ),
  s(
    'format.reference',
    '{scheme}{start}…{end}',
    UI,
    'a build’s reference longer than 12 characters: its first 4 and its last 4, after its scheme for the previous build',
    {
      composed: true,
      pattern: /^([a-z0-9]+:(\/\/)?)?\S{4}…\S{4}$/,
    }
  ),
  s(
    'format.hex',
    '{start}…{end}',
    UI,
    'a hexadecimal value of 40 characters or more among a call’s facts: its first 6 and its last 4, whole in the tooltip',
    {
      composed: true,
      pattern: /^(0x)?[0-9a-f]{6}…[0-9a-f]{4}$/i,
    }
  ),
  s(
    'format.monogram',
    '{letter}',
    UI,
    'in place of the icon of a dApp that has none: the first letter of its name in upper case, “?” for no name',
    {
      composed: true,
      pattern: /^[A-Z?]$/,
    }
  ),
  s('format.count', '{count}', UI, 'a count as digits (the first figure of Summary)', {
    composed: true,
    pattern: /^\d+$/,
  }),

  ...validatorStrings(),
  s(
    'manifest-error.signature-reason',
    'signature: {reason}',
    'src/main/dapps/manifest-fetcher.js',
    'a line under Validation errors on the Update failed notice, when the new build’s manifest carries a signature that does not verify (SPEC §4.6); {reason} is one of bad_public_key, bad_signature, mismatch, verify_failed',
    {
      composed: true,
      pattern: /^signature: [a-z_]+$/,
      surface: ['sheet-update-failed'],
      where: [at('dapp-notice-errors')],
    }
  ),
  ...PAGES.STRINGS,
];

// Where two strings read the same, the places each one stands for.
const IN = {
  'pane.identity.title': ['dapps-identity-screen'],
  'pane.identity.create': ['dapps-identity-screen-btn'],
  'pane.unlock.title': ['dapps-unlock-screen'],
  'pane.unlock.button': ['dapps-unlock-screen-btn'],
  'pane.banner.files': ['dapps-banner-files'],
  'pane.settings.header': ['dapps-header-settings'],
  'consent.add': ['dapp-sheet-approve'],
  'update.title': ['dapp-sheet'],
  'unlock.title': ['dapp-sheet', 'dapp-sheet-approve'],
  'notice.row.action': ['dapp-notice-facts', 'dapp-remove-table'],
  'notice.version.unknown': ['dapp-notice-facts', 'dapp-notice-version'],
  'update.row.auto-approve': ['dapp-notice-facts', 'dapp-notice-auto-approve'],
  'failed.permissions': ['dapp-notice-facts'],
  'failed.settings': ['dapp-sheet-reject'],
  'remove.info-name': ['dapp-remove-table', 'dapp-remove-info'],
  'prompt.action.info-name': ['dapp-percall-facts', 'dapp-percall-action-info'],
  'prompt.fact.type-unknown': ['dapp-percall-facts'],
  'unlock.reason.dapps-page': ['dapp-unlock-for'],
};
for (const row of STATES)
  IN[`state.${row.id}.label`] = [
    'dapp-indicator',
    'dapps-banner-label',
    'dapps-list-dot',
    'dapp-tile',
    'dapp-about-head',
  ];
for (const action of Object.keys(ACTION_LABELS)) IN[`state.action.${action}`] = ['dapps-banner-go'];
for (const [id, tests] of Object.entries(IN)) {
  const entry = STRINGS.find((e) => e.id === id);
  if (!entry) throw new Error(`strings.js: IN names ${id}, which is not an entry`);
  if (entry.in) throw new Error(`strings.js: ${id} names its places itself`);
  entry.in = tests;
}

// The gallery's own words, beside everything in cast.js: what its dApps, its
// calls and its files say. Not the host's, so not in the catalogue.
const FIXTURE = [
  // keys, references and identifiers
  /^[a-z0-9-]+\.eth$/,
  /^dev:[a-z]+:8790$/,
  /^[0-9a-f]{40,}$/,
  /^rad:z[1-9A-HJ-NP-Za-km-z]+$/,
  /^https:\/\/[a-z]+\.example\/\S*$/,
  // what the gallery's calls carry: names, types, paths, values
  /^[a-z0-9-]+\.(md|txt|png|json|html)$/,
  ...PAGES.FIXTURE,
  /^(text|image|application)\/[a-z]+$/,
  'notebook',
  'notebooks/shared',
  'notebooks/announcements',
  '1a2b, 3c4d',
  'index.html, style.css, notes/march.html …and 2 more',
  'Export drops the last heading',
  'bug, export',
  'A very long report',
  'solved',
  'radicle_getIdentity',
  'waku:relay',
  'waku',
];

// A saved page's text that is the gallery's own, by the place it is drawn in:
// the content a call carries, a release note, a reason, a description.
const FIXTURE_PLACES = new Set([
  'dapp-percall-content',
  'dapp-custody-content',
  'dapp-release-note-text',
  'dapp-sheet-description',
  'dapp-sheet-name',
  ...PAGES.FIXTURE_PLACES,
]);
const FIXTURE_CLASSES = new Set([
  'dapps-perm-why',
  'dapps-banner-name-text',
  'dapps-list-name',
  ...PAGES.FIXTURE_CLASSES,
]);

// Text drawn as lines, each a string of its own.
const LINES = new Set(['dapp-notice-errors']);

module.exports = {
  STRINGS,
  FIXTURE,
  FIXTURE_PLACES,
  FIXTURE_CLASSES,
  LINES,
  JOINED: PAGES.JOINED,
};
