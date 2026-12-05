// What each control of the dApps surfaces does, by its data-test.
//
//   test      the control's data-test; a name ending in * is a family (one
//             per permission, per row)
//   label     what it reads, or says to a screen reader
//   does      what a click (or a change) does
//   unlock    whether it asks for the identity to be unlocked first
//   confirm   what it asks before acting, when it does
//   log       what it writes to the activity log (the event's name)
//   hidden, disabled   when it is not shown, or cannot be used
//   on        for the two buttons at a sheet's foot, which every sheet
//             relabels: one entry per sheet
//   notCaptured   why no gallery state shows it, when none does
//
// A specific name comes before the family that would also match it.
// build.js fails when a saved page has a control that is not here, or has no
// data-test: describe it here, and name it in the source.

'use strict';

const NO = 'no';
const ARMED =
  'for half a second after the sheet appears, so a click meant for the page cannot answer it';

const CONTROLS = [
  // The address bar.
  {
    test: 'dapp-indicator',
    label:
      'dApp (the letter d alone on a narrow window); its tooltip and accessible name are the tab’s state',
    does: 'Opens the sidebar on the dApps pane. When a prompt of this tab waits it shows that prompt; when a notice waits (an update, a build that cannot be read, a changed signing key) it opens the notice, unless the pane shows its create identity or unlock screen.',
    unlock: NO,
    log: 'nothing',
    hidden: 'on every tab that is not a dApp’s: no dapp scheme, no dev: address',
  },

  // The pane.
  {
    test: 'sidebar-tab-dapps',
    label: 'dApps',
    does: 'Shows the dApps pane in the sidebar.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-identity-screen-btn',
    label: 'Create identity',
    does: 'Opens Freedom’s identity onboarding. Finishing it answers a dApp’s request that was waiting for an identity.',
    unlock: NO,
    log: 'nothing',
    hidden: 'once an identity exists (its screen stands in place of the pane only until then)',
  },
  {
    test: 'dapps-identity-import',
    label: 'Import a recovery phrase',
    does: 'Opens the same onboarding at importing a recovery phrase.',
    unlock: NO,
    log: 'nothing',
    hidden: 'once an identity exists',
  },
  {
    test: 'dapps-unlock-screen-btn',
    label: 'Unlock',
    does: 'Shows the unlock prompt in the pane; a prompt already waiting for an answer is shown instead.',
    unlock: 'it is the unlock',
    log: 'nothing',
    hidden: 'after the first unlock of a session, and while no identity exists',
  },
  {
    test: 'dapps-banner-details',
    label: 'Details (an icon)',
    does: 'Opens the dApp’s details page, freedom://dapps/<key>, in a tab (the one that already shows it, if any).',
    unlock: NO,
    log: 'nothing',
    hidden: 'on a tab that is not a dApp',
    disabled: 'until the dApp is added',
  },
  {
    test: 'dapps-banner-pause',
    label: 'Pause, or Resume while the dApp is paused (an icon: two bars, or a triangle)',
    does: 'Pauses the dApp: its calls fail until it is resumed. On a paused dApp, resumes it.',
    unlock: 'Resume asks while the identity is locked (“Resume the dApp”); Pause never does',
    log: 'dapp-paused, dapp-resumed',
    hidden: 'on a tab that is not a dApp',
    disabled: 'until the dApp is added',
  },
  {
    test: 'dapps-banner-files',
    label: 'Files (an icon)',
    does: 'Opens freedom://files filtered to this dApp’s files.',
    unlock: NO,
    log: 'nothing',
    hidden: 'on a tab that is not a dApp',
    disabled: 'until the dApp is added',
  },
  {
    test: 'dapps-banner-go',
    label:
      'An arrow; its tooltip and accessible name are the state’s action: Add, Show, Review (Identity needed and Locked have none: the pane’s screens stand in place of the banner in those states)',
    does: 'Add (Not connected): asks for the Add dApp sheet with every permission the manifest names. Show (Action required): shows the prompt that waits. Review (Update waiting, Signing key changed, Error reading this dApp): opens the notice that is unanswered: the update notice, the signing-key warning or Update failed.',
    unlock:
      'no: the sheet that Add opens asks on its own Add, and a notice that Review opens on its own answer',
    log: 'nothing itself: the sheet’s answer is what is logged',
    hidden:
      'in the states with no action: Not a dApp, Connected, Paused, Agent in control, Provider unavailable, Update Freedom',
    disabled: 'while an Add it started is being answered',
  },
  {
    test: 'dapps-header-summary',
    label: 'Summary',
    does: 'Collapses or opens the section; kept per profile. Open at first.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-header-dapps',
    label: 'dApps',
    does: 'Collapses or opens the section; kept per profile. Open at first.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-header-log',
    label: 'Activity log',
    does: 'Collapses or opens the section; kept per profile. Open at first.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-header-settings',
    label: 'Settings',
    does: 'Collapses or opens the section; kept per profile. Closed at first.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-dev-group',
    label: 'Developer settings, with the tag DEV while the development realm is on',
    does: 'Collapses or opens the section; kept per profile. Closed at first.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-open-launcher',
    label: 'Added dApps and its figure',
    does: 'Opens freedom://dapps.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-open-files',
    label:
      'In the pane: Files storage, its figure and its bar. On freedom://dapps: Files, the second button at the right of the toolbar',
    does: 'Opens freedom://files (from freedom://dapps, in a new tab).',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-list-row',
    label: 'The dApp’s icon and name, DEV for a dev: dApp; accessible name “<name>, <state>”',
    does: 'Opens the dApp’s details page.',
    unlock: NO,
    log: 'nothing',
    hidden: 'no rows while no dApp is added (“No dApps added yet”)',
  },
  {
    test: 'dapps-log-earlier',
    label: '› view previous session logs',
    does: 'Opens freedom://dapps/log.',
    unlock: NO,
    log: 'nothing',
    hidden: 'while no earlier session is kept',
  },
  {
    test: 'dapps-info-agent',
    label: 'i (About Freedom Agent and shared files)',
    does: 'Shows or hides the note under the row.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-toggle-agent-read',
    label: 'Agent can read shared files (a switch)',
    does: 'Lets Freedom Agent list and read every file marked shared, or stops it.',
    unlock:
      'turning it on asks while the identity is locked (“Freedom Agent shared access”); turning it off never does',
    log: 'switch (an entry of Freedom Agent: which switch, on or off)',
  },
  {
    test: 'dapps-info-agent-add',
    label: 'i (About files Freedom Agent adds)',
    does: 'Shows or hides the note under the row.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-toggle-agent-add',
    label: 'Agent can add shared files (a switch)',
    does: 'Lets Freedom Agent add shared files, or stops it.',
    unlock:
      'turning it on asks while the identity is locked (“Freedom Agent shared access”); turning it off never does',
    log: 'switch (an entry of Freedom Agent: which switch, on or off)',
  },
  {
    test: 'dapps-note-files-link',
    label: 'freedom://files',
    does: 'Opens freedom://files.',
    unlock: NO,
    log: 'nothing',
    hidden: 'until the (i) of Agent can add shared files is clicked',
  },
  {
    test: 'dapps-pool-cap',
    label:
      'Total dApp storage (a list: 4 GB, 8 GB, 16 GB, 32 GB, and the figure in force when it is none of them, marked “(custom)”)',
    does: 'Sets the storage all dApps’ files share.',
    unlock:
      'a larger figure asks while the identity is locked (“Raise total dApp storage”); a smaller one never does',
    log: 'pool-cap-changed (from, to)',
  },
  {
    test: 'dapps-restore-notes',
    label: 'Restore; “Restored” for 1.2 seconds after a click',
    does: 'Brings back every standing note that was dismissed.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-info-dev',
    label: 'i (About the development realm)',
    does: 'Shows or hides the note under the row.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapps-toggle-dev',
    label: 'Development realm (a switch)',
    does: 'Admits http://<label>.localhost:<port> pages as dApps, or stops admitting them.',
    unlock:
      'turning it on asks while the identity is locked (“Turn on the developer setting”), and stays off while no identity exists; turning it off never does',
    log: 'developer-setting (on or off)',
  },
  {
    test: 'dapps-wipe-dev',
    label: 'Wipe dev data',
    does: 'Removes every dev: dApp with its grants, its Safe and its files, and their entries from the log.',
    unlock: NO,
    confirm: 'the system’s dialog: “Wipe every development-realm dApp, its grants and its files?”',
    log: 'dev-wiped (how many dApps)',
    hidden: 'while the development realm is off',
  },

  // Every sheet, notice and prompt.
  {
    test: 'dapp-sheet-back',
    label: 'Back',
    does: 'Hides the sheet. A request keeps waiting and the label in the address bar, or Show in the banner, brings it back; a notice stays unanswered. On the unlock prompt and on Remove dApp it is Cancel.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapp-sheet-copy',
    label: 'Copy key (an icon; tooltip “Copy the full key”, “Copied” for a second after a click)',
    does: 'Copies the dApp’s whole key.',
    unlock: NO,
    log: 'nothing',
    hidden: 'on the unlock prompt, which has no header',
  },
  {
    test: 'dapp-sheet-reject',
    label: 'The left button; each sheet names it',
    disabled: ARMED,
    on: [
      {
        sheet: 'Add dApp, Permissions update',
        label: 'Decline',
        does: 'Refuses the request: nothing is granted, and the call that asked fails as rejected by the user.',
        unlock: NO,
        log: 'on Add dApp nothing: a site that was never added leaves no entry. On Permissions update sheet-declined (the permissions asked for)',
      },
      {
        sheet: 'Update',
        label: 'Decline',
        does: 'Closes the notice unanswered: the dApp stays in Update waiting on the build it was added with.',
        unlock: NO,
        log: 'notice-declined (the kind, the two versions)',
      },
      {
        sheet: 'Update failed',
        label: 'Settings (with an arrow)',
        does: 'Opens the dApp’s details page in a tab; the notice stays.',
        unlock: NO,
        log: 'nothing',
      },
      {
        sheet: 'Signing key changed',
        label: 'Remove… (red)',
        does: 'Closes the notice and shows Remove dApp.',
        unlock: NO,
        log: 'nothing itself',
      },
      {
        sheet: 'Remove dApp',
        label: 'Cancel',
        does: 'Closes the sheet; nothing is removed.',
        unlock: NO,
        log: 'nothing',
      },
      {
        sheet: 'A per-call prompt',
        label: 'Reject',
        does: 'Refuses this one call: it fails as rejected by the user.',
        unlock: NO,
        log: 'the call’s own entry, as refused',
      },
      {
        sheet: 'A prompt on a tab Freedom Agent holds',
        label: 'Reject',
        does: 'Refuses this one call.',
        unlock: NO,
        log: 'the call’s own entry, as refused; counted among the prompts answered of the hold',
      },
      {
        sheet: 'The storage prompt',
        label: 'Reject',
        does: 'Leaves the allowance as it is: the write fails for want of space. Closing the sidebar does the same.',
        unlock: NO,
        log: 'the write’s own entry, as failed',
      },
      {
        sheet: 'Unlock',
        label: 'Cancel',
        does: 'Dismisses the prompt: the identity stays locked and what asked for it does not happen.',
        unlock: NO,
        log: 'nothing',
      },
    ],
  },
  {
    test: 'dapp-sheet-approve',
    label: 'The right button; each sheet names it',
    disabled: `${ARMED}; on the storage prompt, also while the slider rests on the current allowance`,
    on: [
      {
        sheet: 'Add dApp',
        label: 'Add',
        does: 'Adds the dApp with the permissions whose switches are on, and with none where every switch is off.',
        unlock:
          'yes, when at least one switch is on and the identity is locked: the sheet closes and the unlock prompt follows the click, named for the dApp (unlock/for-add). Dismissed, nothing is added. With every switch off it asks for no unlock',
        log: 'dapp-added, capability-granted (and always-allow for a permission whose Auto-approve changes)',
      },
      {
        sheet: 'Permissions update',
        label: 'Add',
        does: 'Grants the requested permissions whose switches are on, and withdraws a held one whose switch was turned off.',
        unlock:
          'yes, when it grants anything new and the identity is locked: the unlock prompt follows the click. Dismissed, nothing is granted and nothing is withdrawn. Before the first unlock of a session the unlock prompt comes before the sheet instead',
        log: 'capability-granted, capability-revoked',
      },
      {
        sheet: 'Update',
        label: 'OK',
        does: 'Accepts the new build: its manifest replaces the one added, with the requested permissions whose switches are on.',
        unlock: 'asks while the identity is locked (“Approve the update”)',
        log: 'update-approved (the two versions, what was added and removed, the release note shown); rotation-accepted when the key was rotated',
      },
      {
        sheet: 'Update failed',
        label: 'OK',
        does: 'Acknowledges the notice. Nothing else changes: the dApp stays blocked until a valid build arrives.',
        unlock: 'asks while the identity is locked (“Approve the update”)',
        log: 'notice-acknowledged (the kind)',
      },
      {
        sheet: 'Signing key changed',
        label: 'Re-add…',
        does: 'Sets the previous build’s data aside, drops every grant, and asks for the new build’s Add dApp sheet. When the data cannot be set aside it does nothing and a red box says so.',
        unlock: 'asks while the identity is locked (“Approve the update”)',
        log: 'dapp-readded (the two versions)',
      },
      {
        sheet: 'Remove dApp',
        label: 'Remove (red)',
        does: 'Removes the dApp with its Safe and its private files, and with what else is ticked.',
        unlock: NO,
        confirm: 'the sheet is the confirmation',
        log: 'dapp-removed (shared files removed or kept)',
      },
      {
        sheet: 'A per-call prompt',
        label: 'Allow',
        does: 'Lets this one call through. With Auto-approve on, the same permission is not asked for again.',
        unlock: 'asked before the prompt is shown',
        log: 'the call’s own entry; always-allow when Auto-approve was on',
      },
      {
        sheet: 'A prompt on a tab Freedom Agent holds',
        label: 'Allow',
        does: 'Lets this one call through. With Auto-approve on, writes (or copies) of this dApp are not asked about again while Freedom Agent holds a tab.',
        unlock: 'asked before the prompt is shown',
        log: 'the call’s own entry; agent-auto-approve when Auto-approve was on',
      },
      {
        sheet: 'The storage prompt',
        label: 'Allow',
        does: 'Sets the dApp’s storage allowance to the figure chosen; the write goes on.',
        unlock:
          'yes, while the identity is locked: the unlock prompt follows the click, and when that is dismissed the write is rejected as by Reject',
        log: 'allowance-changed (from, to)',
      },
      {
        sheet: 'Unlock',
        label: 'Unlock',
        does: 'Unlocks the identity with the password typed. A wrong one shows a red line under the field.',
        unlock: 'it is the unlock',
        log: 'session-unlocked (“Identity unlocked”) for an unlock after the session’s first; the first has no such line: it starts the session in the log (“new session”)',
      },
    ],
  },
  {
    test: 'dapp-sheet-info-*',
    label: 'i (About this permission), after the last word of a permission row',
    does: 'Shows or hides the note under the row: what the permission allows.',
    unlock: NO,
    log: 'nothing',
    hidden: 'on a row that is struck through (relinquished or revoked)',
  },
  {
    test: 'dapp-sheet-toggle-*',
    label: 'Grant: <the permission> (a switch, on at first)',
    does: 'Chooses whether the sheet’s right button grants this permission. Nothing happens until that button is pressed.',
    unlock: NO,
    log: 'nothing itself',
    hidden: 'on a row that is struck through',
  },
  {
    test: 'dapps-note-dismiss',
    label: 'Dismiss this message (an X; tooltip “Dismiss”)',
    does: 'Hides the standing note it sits on, here and wherever else the same note is drawn, for this profile. Dismissed messages, Restore in the pane’s Settings brings it back.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapp-release-note-url',
    label:
      'On an update notice: More from the author, with an arrow (tooltip: the note’s address). On the details page, under Release note: the address itself, whole',
    does: 'Opens the note’s address in a new tab. A notice stays unanswered on the dApp’s tab.',
    unlock: NO,
    log: 'nothing',
    hidden: 'for a release note with no address',
  },
  {
    test: 'dapp-notice-build-info',
    label: 'i (About the build)',
    does: 'Shows or hides the previous build’s reference under the Build row.',
    unlock: NO,
    log: 'nothing',
    hidden: 'when the previous build has no reference',
  },
  {
    test: 'dapp-notice-build-copy',
    label: 'Copy build (an icon)',
    does: 'Copies the new build’s whole reference.',
    unlock: NO,
    log: 'nothing',
    hidden: 'when the new build has no reference',
  },
  {
    test: 'dapp-notice-build-was-copy',
    label: 'Copy previous build (an icon)',
    does: 'Copies the previous build’s whole reference.',
    unlock: NO,
    log: 'nothing',
    hidden: 'until the (i) of the Build row is clicked',
    // Drawn on one saved page; the three notices share the row.
    surface: ['sheet-update', 'sheet-update-failed', 'sheet-key-change'],
  },
  {
    test: 'dapp-remove-info',
    label: 'i (About this action)',
    does: 'Shows or hides the note under the Action of Remove dApp.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapp-remove-*',
    label:
      'A checkbox at the end of each row of Remove dApp: safe, private, previous-build, previous-identity (ticked and locked; tooltip “Always deleted with the dApp”), shared and seeds (unticked)',
    does: 'shared: also delete the dApp’s shared files. seeds: also stop seeding the repositories the dApp seeded. Nothing happens until Remove is pressed.',
    unlock: NO,
    log: 'nothing itself',
    hidden: 'shared, seeds, previous-build and previous-identity: when the dApp has none',
    disabled: 'safe, private, previous-build and previous-identity: always',
  },
  {
    test: 'dapp-percall-action-info',
    label: 'i (About this action)',
    does: 'Shows or hides the note under the Action: what this call does.',
    unlock: NO,
    log: 'nothing',
    hidden: 'on a prompt whose registry entry has no info',
  },
  {
    test: 'dapp-percall-auto-info',
    label: 'i (About auto-approve)',
    does: 'Shows or hides the note under Auto-approve.',
    unlock: NO,
    log: 'nothing',
    hidden: 'on a prompt that does not offer Auto-approve',
  },
  {
    test: 'dapp-percall-auto',
    label: 'Auto-approve (a switch, off at first)',
    does: 'With it on, Allow also sets Auto-approve for this permission of this dApp. Nothing happens until Allow is pressed.',
    unlock: NO,
    log: 'nothing itself',
    hidden:
      'on a prompt whose permission cannot be auto-approved, on a tab Freedom Agent holds, and for unseeding a repository the dApp did not seed (seeded by hand, or by another dApp)',
  },
  {
    test: 'dapp-percall-copy',
    label: 'Copy the <row’s label> (an icon)',
    does: 'Copies the whole value of a row that shows a long hexadecimal value shortened.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapp-custody-action-info',
    label: 'i (What this prompt shows; on the Safe read prompt, How long the answer holds)',
    does: 'Shows or hides the note under the Action.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapp-custody-auto-info',
    label: 'i (About auto-approve)',
    does: 'Shows or hides the note under Auto-approve.',
    unlock: NO,
    log: 'nothing',
    hidden: 'on a prompt that does not offer Auto-approve',
  },
  {
    test: 'dapp-custody-auto',
    label: 'Auto-approve (a switch, off at first)',
    does: 'With it on, Allow also turns on the dApp’s setting that lets its file writes (or copies) through while Freedom Agent holds a tab.',
    unlock: NO,
    log: 'nothing itself',
    hidden: 'on every prompt but a file write and a file copy',
  },
  {
    test: 'dapp-storage-info',
    label: 'i (About total storage)',
    does: 'Shows or hides the note under the heading.',
    unlock: NO,
    log: 'nothing',
  },
  {
    test: 'dapp-storage-range',
    label:
      'Storage allowance (a slider: the current allowance, then each figure offered up to the total dApp storage)',
    does: 'Chooses the allowance Allow will set. It starts on the smallest figure that lets the write through.',
    unlock: NO,
    log: 'nothing itself',
  },
  {
    test: 'dapp-unlock-touchid',
    label: 'Unlock with Touch ID',
    does: 'Asks the system for Touch ID and unlocks the identity. A failure shows a red line under the field; a cancelled one shows nothing.',
    unlock: 'it is the unlock',
    log: 'nothing',
    hidden: 'where the device has no Touch ID, or it is not set up for the vault',
  },
  {
    test: 'dapp-unlock-password',
    label: 'Password (a field)',
    does: 'Takes the password; Enter unlocks, like the Unlock button.',
    unlock: 'it is the unlock',
    log: 'nothing',
  },
  ...require('./controls-pages').CONTROLS,
];

module.exports = { CONTROLS };
