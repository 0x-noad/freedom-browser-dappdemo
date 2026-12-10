// What each control of the pages does (freedom://dapps, a dApp's details
// page, freedom://files, freedom://dapps/log), of the Activity log's lines,
// and of what the dApps work adds elsewhere. controls.js joins it to the
// first part and says what an entry holds.

'use strict';

const NO = 'no';
const NOTHING = 'nothing';
const LOCKED_SCREEN =
  'no: before the first unlock of a session the page shows its locked screen and nothing else';
const PICKER =
  'The folder is chosen in the system’s own box, which the gallery stands in for (unreached.js).';

const CONTROLS = [
  // The Activity log's lines, wherever they are drawn.
  {
    test: 'dlog-row-head',
    label:
      'A line of the log that opens: its time, who acted, ▸ (▾ while open), its label and what was done',
    does: 'Opens the line in place to its entries, or closes it: a visit’s calls, what Freedom Agent did in a conversation, the prompts answered on a tab it held. A line with nothing to open is no button.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'dlog-past-session',
    label: '▸ session, and when it ran (“2 Nov 2026 09:30 – 10:00”)',
    does: 'Opens an earlier session in place to its lines, or closes it. Under a filter or a search every session with a matching line is open and the others are left out.',
    unlock: NO,
    log: NOTHING,
    hidden: 'the latest session, which is always open under its “new session” line',
  },

  // freedom://dapps, the launcher.
  {
    test: 'dapps-page-unlock-btn',
    label: 'Unlock',
    does: 'Asks the window for the unlock prompt, which the dApps pane draws (“dApps” under its heading). Once unlocked the page shows what its address names.',
    unlock: 'it is the unlock',
    log: 'nothing: this unlock is the session’s first, which starts the session in the log (“new session”)',
    hidden: 'after the first unlock of a session, and while no identity exists',
  },
  {
    test: 'dapps-page-identity-btn',
    label: 'Create identity',
    does: 'Asks the window to open Freedom’s identity onboarding.',
    unlock: NO,
    log: NOTHING,
    hidden: 'once an identity exists',
  },
  {
    test: 'dapps-search',
    label: 'Search dApps (a field; “Search dApps…” while empty)',
    does: 'Shows the tiles whose name or key holds what is typed, as it is typed; “No dApp matches” when none does. The count under the heading does not change.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'dapps-open-log',
    label: 'Log (accessible name: Activity log)',
    does: 'Shows freedom://dapps/log in this tab.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'dapp-tile',
    label:
      'The dApp’s icon with its state’s dot, its name, its key, its version as a tag and DEV for a dev: dApp',
    does: 'Shows the dApp’s details page in this tab.',
    unlock: NO,
    log: NOTHING,
    hidden: 'no tiles while no dApp is added (“No dApps yet”)',
  },

  // A dApp's details page.
  {
    test: 'dapp-back',
    label: '← All dApps',
    does: 'Shows freedom://dapps in this tab.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'dp-copy',
    label:
      'Two sheets (an icon); tooltip and accessible name say what it copies: Copy the key, Copy the build reference, Copy the signing key, Copy the feed identity, Copy the account',
    does: 'Puts the whole value on the clipboard and shows a check for 1.2 seconds.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'dapp-pause',
    label: 'Pause; Resume while the dApp is paused',
    does: 'Pauses the dApp: its calls fail until it is resumed, its wallet is disconnected, nothing is deleted. On a paused dApp, resumes it.',
    unlock: 'Resume asks while the identity is locked (“Resume the dApp”); Pause never does',
    log: 'dapp-paused, dapp-resumed',
    disabled: 'while the dApp is blocked (its latest build has no valid manifest)',
  },
  {
    test: 'dapp-launch',
    label: 'Launch',
    does: 'Opens the dApp in a new tab, at the address it was added from.',
    unlock: NO,
    log: 'nothing itself; the new tab starts a visit',
    disabled: 'while the dApp is blocked',
  },
  {
    test: 'dapp-homepage',
    label:
      'The manifest’s homepage without its scheme, cut after 28 characters; the address whole in the tooltip',
    does: 'Opens the homepage in a new tab. Nothing is fetched from it before the click.',
    unlock: NO,
    log: NOTHING,
    hidden: 'when the manifest gives no homepage',
  },
  {
    test: 'dapp-source',
    label: 'The manifest’s source without its scheme, cut after 28 characters (a rad: id after 16)',
    does: 'Opens the source in a new tab; a rad: source opens the repository’s page.',
    unlock: NO,
    log: NOTHING,
    hidden: 'when the manifest gives no source',
  },
  {
    test: 'dapp-author-link',
    label: 'The author’s name (the author’s address, when the manifest gives no name)',
    does: 'Opens the author’s address in a new tab.',
    unlock: NO,
    log: NOTHING,
    hidden: 'when the manifest gives the author no address: the name is then plain text',
  },
  {
    test: 'safe-unlock',
    label: 'Unlock',
    does: 'Asks for the unlock prompt (“Open a safe”); once unlocked the tile lists the Safe’s keys.',
    unlock: 'it is the unlock',
    log: 'identity unlocked',
    hidden: 'while the identity is unlocked',
  },
  {
    test: 'safe-export',
    label: 'Export',
    does: `Writes the Safe’s values to a folder the user chooses. ${PICKER}`,
    unlock:
      'yes, while the identity is locked (“Export a safe”); the button is drawn only while unlocked',
    log: 'data-exported (safe)',
    hidden: 'while the identity is locked, and while the Safe holds no key',
  },
  {
    test: 'safe-delete-all',
    label: 'Delete (a bin; tooltip and accessible name: Delete all)',
    does: 'Deletes every key of the dApp’s Safe.',
    unlock: NO,
    confirm:
      'the system’s box: “Delete everything <name> keeps in its safe? This cannot be undone.”',
    log: 'safe-deleted (all)',
    hidden: 'while the identity is locked, and while the Safe holds no key',
  },
  {
    test: 'safe-copy',
    label: 'copy (accessible name: Copy the value of <key>)',
    does: 'Has Freedom put the value on the clipboard (the value never comes to the page) and reads “copied” for 1.2 seconds.',
    unlock: 'yes, while the identity is locked (“Copy a safe value”)',
    log: 'safe-copied (the value’s kind and size, never its key)',
    hidden: 'while the identity is locked: the keys are not listed',
  },
  {
    test: 'safe-delete',
    label: 'delete (accessible name: Delete <key>)',
    does: 'Deletes that key and its value.',
    unlock: NO,
    confirm: '“Delete <key>? This cannot be undone.”',
    log: 'safe-deleted (value)',
    hidden: 'while the identity is locked',
  },
  {
    test: 'safe-held-export',
    label: 'Export',
    does: `Writes the Safe a previous build left to a folder the user chooses. ${PICKER}`,
    unlock: 'yes, while the identity is locked (“Export a safe”)',
    log: 'data-exported (held-safe)',
    hidden:
      'unless the dApp was re-added after a signing-key change and the build before it left a Safe',
  },
  {
    test: 'safe-held-delete',
    label: 'Delete',
    does: 'Deletes the Safe a previous build left.',
    unlock: NO,
    confirm: 'the system’s box: “Delete the safe of the previous build? This cannot be undone.”',
    log: 'safe-deleted (previous-build)',
    hidden: 'unless a previous build left a Safe',
  },
  {
    test: 'safe-previous-delete',
    label: 'Delete',
    does: 'Deletes what the dApp’s Safe holds that another recovery phrase encrypted.',
    unlock: NO,
    confirm:
      'the system’s box: “Delete what a previous identity left of this safe? This cannot be undone.”',
    log: 'safe-deleted (previous-identity)',
    hidden: 'unless the Safe holds values of a previous identity',
  },
  {
    test: 'dapp-allowance-up',
    label: 'An arrow up (accessible name: Raise the allowance to <size>)',
    does: 'Sets the dApp’s storage allowance to the next larger of 1, 2, 4 and 8 GB.',
    unlock: 'yes, while the identity is locked (“Raise the storage allowance”)',
    log: 'allowance-changed',
    disabled: 'when no larger figure fits under Total dApp storage',
  },
  {
    test: 'dapp-allowance-down',
    label: 'An arrow down (accessible name: Lower the allowance to <size>)',
    does: 'Sets the allowance to the next smaller of those figures. Nothing is deleted: a dApp over its allowance cannot write until it is under again.',
    unlock: NO,
    log: 'allowance-changed',
    disabled: 'at the smallest figure',
  },
  {
    test: 'files-open-explorer',
    label: 'How many files the dApp has (“4 files”)',
    does: 'Opens freedom://files in a new tab, filtered to this dApp’s files.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'swarm-published',
    label:
      'How many of the dApp’s files carry a publication record (not how many times it published)',
    does: 'Opens freedom://publish in a new tab.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'swarm-copy',
    label: 'copy (accessible name: Copy the feed’s address, or Copy the reference)',
    does: 'Puts the reference on the clipboard and reads “copied” for 1.2 seconds.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'swarm-view',
    label: 'view',
    does: 'Opens bzz://<reference>/ in a new tab: what a feed points at now, or what was published.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'radicle-seed-copy',
    label: 'copy (accessible name: Copy the repository id)',
    does: 'Puts the repository’s rad: id on the clipboard and reads “copied” for 1.2 seconds.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'radicle-seed-unseed',
    label: 'unseed (accessible name: Unseed <rad: id>)',
    does: 'Has the Radicle node stop seeding the repository, at once; its line goes when the node did.',
    unlock: NO,
    confirm: 'none',
    log: 'provider-control (radicle, unseed)',
  },
  {
    test: 'wallet-disconnect',
    label: 'Disconnect',
    does: 'Ends the wallet’s connection to the dApp; the Wallet tile goes.',
    unlock: NO,
    confirm: 'none',
    log: 'wallet-disconnected',
    hidden: 'no Wallet tile while no wallet is connected to the dApp',
  },
  {
    test: 'cap-info',
    label: 'i (accessible name: About this permission)',
    does: 'Shows or hides the permission’s note under its row.',
    unlock: NO,
    log: NOTHING,
    hidden: 'on a permission that has no note',
  },
  {
    test: 'cap-auto',
    label: 'Auto-approve (a checkbox)',
    does: 'Ticked, the permission’s calls run without their prompt; cleared, each asks again.',
    unlock:
      'ticking asks while the identity is locked (“Turn on Auto-approve”); clearing never does',
    log: 'always-allow',
    hidden: 'on a permission that cannot be auto-approved',
    disabled: 'while the permission is switched off, and while the dApp is blocked',
  },
  {
    test: 'cap-switch',
    label: 'A switch (accessible name: <the permission’s consent string>: allowed)',
    does: 'Off revokes the permission: the row stays, muted, and what the provider holds for it is disconnected. On grants it again (or resumes it, if it was only paused).',
    unlock: 'on asks while the identity is locked (“Turn on a permission”); off never does',
    log: 'capability-revoked; capability-granted, or capability-resumed',
    hidden: 'an off permission the governing manifest no longer names is not listed at all',
    disabled: 'every switch while the dApp is blocked',
  },
  {
    test: 'dapp-open-log',
    label: 'History ↗',
    does: 'Opens freedom://dapps/log in a new tab, with the dApp’s name already in its search.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'dapp-agent-control',
    label: 'A switch (accessible name: Allow Freedom Agent control)',
    does: 'Off: on a tab Freedom Agent holds, every call of this dApp that would raise a prompt is refused at once and no prompt is drawn; the two boxes under the row go and are cleared. On: such calls prompt again.',
    unlock: 'on asks while the identity is locked (“Allow Freedom Agent control”); off never does',
    log: 'agent-control',
    disabled: 'while the dApp is blocked',
  },
  {
    test: 'dapp-agent-auto-add',
    label:
      'The checkbox of the first line under Allow Freedom Agent control (the registry’s words)',
    does: 'Ticked, files this dApp adds on a tab Freedom Agent holds are written without their prompt.',
    unlock:
      'ticking asks while the identity is locked (“Turn on Auto-approve”); clearing never does',
    log: 'agent-auto-approve',
    hidden: 'while Allow Freedom Agent control is off',
    disabled: 'for a dApp that does not hold Store files on this device',
  },
  {
    test: 'dapp-agent-auto-copy',
    label:
      'The checkbox of the second line under Allow Freedom Agent control (the registry’s words)',
    does: 'Ticked, copies of shared files this dApp makes on a tab Freedom Agent holds are written without their prompt.',
    unlock:
      'ticking asks while the identity is locked (“Turn on Auto-approve”); clearing never does',
    log: 'agent-auto-approve',
    hidden: 'while Allow Freedom Agent control is off',
    disabled: 'for a dApp that does not hold Store files on this device',
  },
  {
    test: 'dapp-export',
    label: 'Export',
    does: `Writes the dApp’s Safe and its files, private and shared, to a folder the user chooses. ${PICKER}`,
    unlock:
      'yes, while the identity is locked and the dApp’s Safe holds anything (“Export dApp data”)',
    log: 'data-exported (dapp)',
  },
  {
    test: 'dapp-remove',
    label: 'Remove',
    does: 'Asks the window for the Remove dApp sheet, which the dApps pane draws; on Remove there the page goes back to freedom://dapps.',
    unlock: NO,
    confirm: 'the Remove dApp sheet',
    log: 'nothing itself; the sheet’s Remove writes dapp-removed',
  },

  // freedom://files.
  {
    test: 'files-unlock',
    label: 'Unlock',
    does: 'Asks the window for the unlock prompt (“Open your dApp files”). Once unlocked the page shows the list.',
    unlock: 'it is the unlock',
    log: 'nothing: this unlock is the session’s first, which starts the session in the log (“new session”)',
    hidden: 'after the first unlock of a session, and while no identity exists',
  },
  {
    test: 'files-page-identity-btn',
    label: 'Create identity',
    does: 'Asks the window to open Freedom’s identity onboarding.',
    unlock: NO,
    log: NOTHING,
    hidden: 'once an identity exists',
  },
  {
    test: 'files-search',
    label: 'Search files (a field; “Search files…” while empty)',
    does: 'While anything is typed the folders give way to one flat list: the entries whose name, Swarm address, repository id or author (the dApp’s name, or the word in the Author column) holds what is typed, as it is typed; “No file matches” when none does. Emptied, the folders are back as they were.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'files-filter',
    label: 'Filter, then what is chosen: All, an author, a location, or both with “ · ” between',
    does: 'Opens the filter’s menu: All; under Author, every author that has an entry (each dApp by name, with “(removed)” or “(not added)” where that applies, then Agent and User); under Location, Files (shared), Files (private), Swarm and Radicle.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'files-filter-option',
    label: 'A line of the filter’s menu, with a check when chosen',
    does: 'All clears both choices and the folders are back. An author shows that author’s entries; a location shows what is there; either puts one flat list in place of the folders. One of each may be chosen, and choosing a chosen line clears it.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'files-add',
    label: 'Add',
    does: 'Opens the system’s file picker (“Add files to your shared folder”, stood in for by the gallery) and adds the files chosen as the user’s, shared. A file that cannot be added is named in the system’s alert box with the reason.',
    unlock: LOCKED_SCREEN,
    log: 'files-added',
    disabled: 'while the files store is damaged',
  },
  {
    test: 'files-export',
    label: 'Export',
    does: 'Opens a menu: All <n> files and, when the filter or the search shows fewer, The <n> files shown. Nothing happens while there is no file.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'files-export-choice',
    label: 'All <n> files; The <n> files shown',
    does: `Writes those files to a folder the user chooses, each under its author. What a node holds (a Swarm entry, a repository) is not exported. ${PICKER}`,
    unlock: LOCKED_SCREEN,
    log: 'data-exported (files)',
  },
  {
    test: 'files-sort',
    label:
      'Name, Author, Location, Added, Size (the list’s headings), with ↑ or ↓ after the one the list is sorted by',
    does: 'Sorts by that column: ascending on the first click, descending on the second, and on the third the list’s own order again (repositories and folders of files, then files, the newest first). In the folders the entries are sorted inside each folder and the folders keep their order.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'files-folder-twist',
    label:
      'The arrow at the start of a folder’s row (accessible name: Open <name>, or Close <name> while it is open)',
    does: 'Opens the folder in place to what it holds, or closes it; a click anywhere on the folder’s row does the same. Every folder is closed when the page opens. A dApp’s folder closed, the previous build’s folder inside it closes too.',
    unlock: NO,
    log: NOTHING,
    hidden: 'in the flat list of a search or the filter',
  },
  {
    test: 'files-author-link',
    label:
      'The dApp’s icon and the word dApp, with an arrow on hover and on focus; tooltip and accessible name are the dApp’s name, with (DEV) for a dev: dApp',
    does: 'Opens the dApp’s details page in a new tab.',
    unlock: NO,
    log: NOTHING,
    hidden:
      'on an entry of the user’s or of Freedom Agent’s; on one of a dApp the user removed (a grey bin, “<name> (removed)”) and of a site that was never added (a grey question mark, “<address> (not added)”): icon and word are then no link. A folder’s row has no Author',
  },
  {
    test: 'files-folder-link',
    label:
      'The name of a dApp’s folder, and of its previous build’s folder: underlined in the accent with an arrow after it on hover and on focus; tooltip and accessible name are the dApp’s name, with (DEV) for a dev: dApp',
    does: 'Opens the dApp’s details page in a new tab and leaves the folder as it is.',
    unlock: NO,
    log: NOTHING,
    hidden:
      'on the folders that are no dApp’s (Shared, the nodes’); on the folder of a dApp the user removed or of a site never added: the name is then no link, its tooltip “<name> (removed)” or “<address> (not added)”',
  },
  {
    test: 'files-more',
    label: 'Three dots (tooltip: Actions; accessible name: Actions for <name>)',
    does: 'Opens the entry’s menu. For 1.2 seconds after Copy it shows a check (tooltip: Copied). A folder’s row has none.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'files-row-publish',
    label: 'Publish to Swarm',
    does: 'Has Freedom stage a copy of the file and opens freedom://publish in a new tab with the file chosen. Nothing is uploaded until Publish is pressed there. In a private window the system’s alert box says publishing is unavailable.',
    unlock: LOCKED_SCREEN,
    log: 'nothing here; file-published once the publish page published it',
    hidden:
      'except in the menu of a file in Shared, and there while the Swarm node does not run, while Swarm is switched off, and on a file the node already holds',
  },
  {
    test: 'files-row-to-shared',
    label: 'Copy to Shared',
    does: 'Adds a copy to Shared as the user’s file, as Add would; the original stays where it is and its dApp is told nothing. A name taken in Shared gains a number. A copy of the one file a Swarm entry is, is read from the user’s node and is tied to that entry (it has the Swarm icon in Location).',
    unlock:
      'yes, for a dApp’s private file and a previous build’s file while the identity is locked (“Copy a file to Shared”); not for a Swarm entry',
    log: 'file-copied-to-shared',
    hidden:
      'in the menu of a file in Shared, of a repository, of a Swarm entry that is a folder of files or already has its copy in Shared, and of anything of a dev: dApp',
  },
  {
    test: 'files-row-copy',
    label: 'Copy',
    does: 'A file: puts the file itself on the system’s clipboard, to paste into a file manager. A Swarm entry: puts its bzz:// address on the clipboard as text. A repository: its rad: id, as text. The row’s button then shows a check for 1.2 seconds.',
    unlock: LOCKED_SCREEN,
    log: 'file-copied (a file); nothing (an address or an id)',
    hidden: 'in the menu of a previous build’s file',
  },
  {
    test: 'files-row-open',
    label: 'Open',
    does: 'A Swarm entry: opens its bzz:// address in a new tab. A repository: opens its page in a new tab.',
    unlock: NO,
    log: NOTHING,
    hidden: 'in the menu of a file of Files',
  },
  {
    test: 'files-row-export',
    label: 'Export',
    does: `Writes that file of a previous build to a folder the user chooses. ${PICKER}`,
    unlock: LOCKED_SCREEN,
    log: 'data-exported (files)',
    hidden: 'except in the menu of a previous build’s file',
  },
  {
    test: 'files-row-delete',
    label: 'Delete',
    does: 'A file: deletes it from Files and from nowhere else (a copy the Swarm node holds stays in the Swarm folder). A Swarm entry: has the node unpin it; a file of it in Files stays and loses its Location icon. A repository: has the Radicle node stop seeding it, as unseed on the details page does. When the node does not do it, the system’s alert box says so.',
    unlock: NO,
    confirm:
      'the system’s box. A file: “Delete <name>? This cannot be undone.”, with “ dApps reading a shared file will see it disappear.” for a shared file and then “ The copy on your Swarm node stays.” for one the node holds. A previous build’s file: “Delete <name> of the previous build? This cannot be undone.” A Swarm entry: “Delete <name>? This removes it from your Swarm node. It stays on the Swarm network until its postage runs out.” A repository: “Delete <name>? This unseeds the repository on this node.”',
    log: 'files-deleted (a file); node-entry-deleted (a Swarm entry, a repository)',
  },
  {
    test: 'publish-staged-submit',
    label: 'Publish',
    does: 'On freedom://publish, with a file sent from freedom://files: uploads the file through the user’s Swarm node and shows the reference. While the node is not ready the page shows its own message and the file waits.',
    unlock: NO,
    log: 'file-published',
    hidden: 'unless the page was opened by Publish to Swarm on freedom://files',
  },
  {
    test: 'publish-staged-cancel',
    label: 'Cancel',
    does: 'Discards the staged copy and shows the page’s three cards again.',
    unlock: NO,
    log: NOTHING,
    hidden: 'unless the page was opened by Publish to Swarm on freedom://files',
  },

  // freedom://dapps/log.
  {
    test: 'log-back',
    label: '← All dApps',
    does: 'Shows freedom://dapps in this tab.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'log-search',
    label: 'Search the log (a field; “Search…” while empty)',
    does: 'Keeps the lines that hold every word typed, as it is typed: in who acted, the line’s own words, its dApp’s name and key, or its entries. The sessions with such a line are open and the others left out.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'log-filter-type',
    label: 'Type, then what is chosen: All, Session, Settings, Files, Safe, dApp',
    does: 'Opens the menu of the kinds of line.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'log-filter-type-option',
    label: 'A line of the Type menu, with its colour’s dot and a check when chosen',
    does: 'Keeps the lines of that kind; All keeps every line.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'log-filter-who',
    label: 'Who, then what is chosen: All, User, Agent, Browser',
    does: 'Opens the menu of who acted.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'log-filter-who-option',
    label: 'A line of the Who menu, with a check when chosen',
    does: 'Keeps the lines of that actor; All keeps every line.',
    unlock: NO,
    log: NOTHING,
  },
  {
    test: 'log-export',
    label: 'Export',
    does: 'Writes the whole log as JSON lines to a file the user names in the system’s own box (“Export the activity log”, stood in for by the gallery; the file it wrote for the three sessions of log/* is log/export-sample.jsonl).',
    unlock: NO,
    log: 'data-exported (log)',
  },
  {
    test: 'log-clear',
    label: 'Clear all',
    does: 'Deletes every session and every dApp’s activity. The log then holds one session with the line “Cleared the log”.',
    unlock: NO,
    confirm:
      'the system’s box: “Clear the whole log? Every session and every dApp’s activity is deleted. This cannot be undone.”',
    log: 'log-cleared',
  },

  // Elsewhere.
  {
    test: 'swarm-perms-dapp-open',
    label: 'Open dApp details',
    does: 'On the Wallet tab’s Swarm Permissions screen for an added dApp: opens the dApp’s details page in a tab.',
    unlock: NO,
    log: NOTHING,
    hidden:
      'for a site that is no added dApp: the screen then has upstream’s switches, identity and Disconnect',
  },
  {
    test: 'agent-approval-approve',
    label: 'Add file; Replace file when a file of that name by the Agent is already there',
    does: 'On Freedom Agent’s approval card: lets the Agent write the file to the shared folder as author “agent”.',
    unlock: 'not asked on the card',
    log: 'an entry of Freedom Agent’s (added), under its conversation’s line',
    hidden:
      'the button is upstream’s (Approve) on every other approval; the card shows only while an action of the Agent waits',
  },
];

module.exports = { CONTROLS };
