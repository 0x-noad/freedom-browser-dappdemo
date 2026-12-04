// What the code of the captured surfaces can draw that no gallery run
// produces: the state, the function that draws it, and why not. `rows` are
// the FEEDBACK rows of FreedomBrowserDappSpec about it.

'use strict';

module.exports = [
  {
    surface: 'pane',
    state: 'banner-locked',
    what: 'The banner in the state Locked (“Unlock your identity to use dApps.”) with its Unlock action.',
    drawnBy:
      'renderBanner and BANNER_ACTIONS.unlock (src/renderer/lib/dapps-ui.js); the state is dapp-state.js “locked”',
    why: 'The state holds only before the first unlock of a session, and then the pane shows its unlock screen in place of the banner (showScreen). The label in the address bar does show the state (indicator/locked).',
    rows: [157],
  },
  {
    surface: 'pane',
    state: 'banner-identity-needed',
    what: 'The banner in the state Identity needed (“Create an identity to use dApps.”) with its Create identity action.',
    drawnBy:
      'renderBanner and BANNER_ACTIONS["create-identity"] (src/renderer/lib/dapps-ui.js); the state is dapp-state.js “identity-needed”',
    why: 'While no identity exists the pane shows its create identity screen in place of the banner (showScreen). The label in the address bar does show the state (indicator/identity-needed).',
    rows: [157],
  },
  {
    surface: 'pane',
    state: 'wipe-dev-confirm',
    what: 'The confirmation of Wipe dev data: “Wipe every development-realm dApp, its grants and its files?”',
    drawnBy:
      'the click handler of #dapps-wipe-dev in initDappsUi (src/renderer/lib/dapps-ui.js), with window.confirm',
    why: 'A dialog of the system, outside the page: it has no DOM to save and a screenshot of the window does not hold it. Its words are in strings.json.',
  },
  {
    surface: 'pane',
    state: 'settings-storage-open',
    what: 'Total dApp storage with its list open: 4 GB, 8 GB, 16 GB, 32 GB, and a fifth figure when the cap was set to another elsewhere.',
    drawnBy: 'poolCapChooser (src/renderer/lib/dapps-ui.js), a native select',
    why: 'The open list is drawn by the system, outside the page. Its options are in the saved page of pane/settings and in strings.json.',
  },
  {
    surface: 'pane',
    state: 'settings-restored',
    what: 'Dismissed messages, its button reading “Restored” after a click.',
    drawnBy:
      'the click handler of #dapps-restore-notes in initDappsUi (src/renderer/lib/dapps-ui.js)',
    why: 'It lasts 1.2 seconds and nothing holds it: a capture takes longer. The word is in strings.json.',
  },
  {
    surface: 'sheet-consent',
    state: 'copied',
    what: 'A copy button just after a click: its icon in the “copied” colour and its tooltip “Copied” (the key in every sheet’s header, a build, a long identifier).',
    drawnBy: 'copyWithFeedback (src/renderer/lib/dapps-ui.js)',
    why: 'It lasts one second and nothing holds it. The tooltip is in strings.json.',
  },
  {
    surface: 'sheet-consent',
    state: 'scope',
    what: 'A permission row that asks for a wider scope than is held: “<label> (wider scope: …; now …)”.',
    drawnBy:
      'permRow and scopeSummary (src/renderer/lib/dapps-sheet.js), from sheetRows’ scopeChange (src/main/dapps/core.js)',
    why: 'No capability of this revision takes a scope (registry.json: every scope is null; manifest-validator.js refuses one), so no request or manifest can carry the row.',
    rows: [158],
  },
  {
    surface: 'sheet-consent',
    state: 'experimental-provider',
    what: 'A provider’s tag reading “<provider> · experimental”.',
    drawnBy:
      'permRow (src/renderer/lib/dapps-sheet.js), from consentRowFor’s experimental (src/main/dapps/core.js)',
    why: 'Every provider of the registry is stable.',
    rows: [158],
  },
  {
    surface: 'sheet-update',
    state: 'auto-approve-off',
    what: 'The update notice’s row Auto-approve “turned off”, and a requested row for a scope the new build widens.',
    drawnBy:
      'showUpdateNotice (src/renderer/lib/dapps-ui.js), from pendingModel’s autoApproveOff and widenedScopes (src/main/dapps/core.js)',
    why: 'Both follow from a capability’s scope changing between two builds, and no capability of this revision takes a scope.',
    rows: [158],
  },
  {
    surface: 'sheet-key-change',
    state: 'readd-refused',
    what: 'The red box under the buttons after Re-add…: “Couldn’t set the old data aside. Free some disk space and try again.”',
    drawnBy: 'the Re-add… handler of showKeyChangeNotice (src/renderer/lib/dapps-ui.js)',
    why: 'It needs the disk to refuse the move of the previous build’s data; the harness has no way to make it.',
  },
  {
    surface: 'sheet-remove',
    state: 'previous-identity',
    what: 'The row “Previous identity” of the Remove dApp sheet.',
    drawnBy:
      'removeModel (src/main/dapps/core.js), drawn by removeTable (src/renderer/lib/dapps-sheet.js)',
    why: 'It needs a Safe kept from an identity that was replaced by another. Not produced in this batch; it is to be tried with details/, which shows the same data.',
  },
  {
    surface: 'unlock',
    state: 'touch-id-failed',
    what: 'The unlock prompt’s error line after Touch ID fails (“Touch ID failed”, or the system’s own words).',
    drawnBy: 'the Touch ID button’s handler in showUnlockPrompt (src/renderer/lib/dapps-ui.js)',
    why: 'It needs the system’s Touch ID sheet, which the harness cannot answer. The same line is captured after a refused password (unlock/for-call-error).',
  },
];
