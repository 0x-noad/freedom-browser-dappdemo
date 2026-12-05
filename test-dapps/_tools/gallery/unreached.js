// What the code of the captured surfaces can draw that no gallery run
// produces: the state, the function that draws it, and why not. `rows` are
// the FEEDBACK rows of FreedomBrowserDappSpec about it.

'use strict';

module.exports = [
  {
    surface: 'pane',
    state: 'banner-locked',
    what: 'The banner in the state Locked: its label alone, with no helper and no action.',
    drawnBy: 'renderBanner (src/renderer/lib/dapps-ui.js); the state is dapp-state.js “locked”',
    why: 'The state holds only before the first unlock of a session, and then the pane shows its unlock screen in place of the banner (showScreen). The label in the address bar does show the state (indicator/locked).',
    rows: [157],
  },
  {
    surface: 'pane',
    state: 'banner-identity-needed',
    what: 'The banner in the state Identity needed: its label alone, with no helper and no action.',
    drawnBy:
      'renderBanner (src/renderer/lib/dapps-ui.js); the state is dapp-state.js “identity-needed”',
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
    surface: 'details',
    state: 'confirmations',
    what: 'What the details page asks before it deletes from a Safe: “Delete {key}? This cannot be undone.” for one value; “Delete everything {dapp} keeps in its safe? This cannot be undone.”; “Delete the safe of the previous build? This cannot be undone.”; “Delete what a previous identity left of this safe? This cannot be undone.”',
    drawnBy: 'confirmThen in safeTile (src/renderer/pages/scripts/dapps.js), with window.confirm',
    why: 'Dialogs of the system, outside the page. Their words are in strings.json (details.safe.*.confirm); the run reads and checks the confirmations it raises.',
  },
  {
    surface: 'files',
    state: 'confirmations',
    what: 'What freedom://files asks before it deletes (“Delete {name}? This cannot be undone.”, with a second sentence for a shared file and a third for one the Swarm node holds a copy of; “Delete {name} of the previous build? …”; “Delete {name}? This removes it from your Swarm node. …” for a Swarm entry; “Delete {name}? This unseeds the repository on this node.”) and what it says when something is refused or fails (a publish in a private window, a file gone, a file the Swarm node did not give, a clipboard that takes no file, an address or an id that could not be copied, an entry still on the Swarm node, a repository still seeded, a file of the development realm, the files Add could not take).',
    drawnBy:
      'confirmDelete, confirmDeleteHeld, confirmNodeDelete, refusalText, publishToSwarm, copyFile, copyAddress, copyToShared and the Add handler of wire (src/renderer/pages/scripts/files.js), with window.confirm and window.alert',
    why: 'Dialogs of the system, outside the page. Their words are in strings.json; the run reads and checks the confirmations it raises.',
  },
  {
    surface: 'files',
    state: 'pickers',
    what: 'The system’s boxes for choosing files or a folder: “Add files to your shared folder”, “Export files to a folder”; on the details page “Export a safe to a folder”, “Export dApp data to a folder”; on the log page “Export the activity log”.',
    drawnBy: 'dialog.showOpenDialog and dialog.showSaveDialog, called from src/main/dapps/core.js',
    why: 'Drawn by the system, outside the window. The run answers them with a stand-in; their titles are in strings.json (picker.*).',
  },
  {
    surface: 'files',
    state: 'copied',
    what: 'A row’s ⋯ button just after Copy: a tick in place of the dots, its tooltip “Copied”.',
    drawnBy: 'showCopied and paintMore (src/renderer/pages/scripts/files.js)',
    why: 'It lasts about a second and nothing holds it. The words are in strings.json.',
  },
  {
    surface: 'files',
    state: 'publish-progress',
    what: 'freedom://publish while a staged file is sent: “Uploading file…”, then “Sending file…” with its bar; and “Upload failed.” when the node refuses.',
    drawnBy:
      'handlePublishStaged, setProgress and showError (src/renderer/pages/scripts/publish.js)',
    why: 'The node is stood in for and answers at once, so the progress view is gone before a capture; a refusal would need the node to fail. The page’s other views are upstream Freedom’s (files/publish-not-ready, files/publish-result).',
  },
  {
    surface: 'log',
    state: 'clear-confirm',
    what: 'The question before Clear all: “Clear the whole log? Every session and every dApp’s activity is deleted. This cannot be undone.”',
    drawnBy:
      'the Clear all handler of wire (src/renderer/pages/scripts/dapps.js), with window.confirm',
    why: 'A dialog of the system, outside the page. The run reads its words and checks them; they are in strings.json.',
  },
  {
    surface: 'unlock',
    state: 'touch-id-failed',
    what: 'The unlock prompt’s error line after Touch ID fails (“Touch ID failed”, or the system’s own words).',
    drawnBy: 'the Touch ID button’s handler in showUnlockPrompt (src/renderer/lib/dapps-ui.js)',
    why: 'It needs the system’s Touch ID sheet, which the harness cannot answer. The same line is captured after a wrong password (unlock/for-call-error).',
  },
];
