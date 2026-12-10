// The message catalogue, second part: the pages (freedom://dapps, a dApp's
// details page, freedom://files, freedom://dapps/log), the Activity log's
// lines wherever they are drawn (the pane, the details page, the log page),
// and what the dApps work adds elsewhere. strings.js joins it to the first
// part and says what an entry holds.
//
// A string of a page names its places (`in`): many read the same on two
// pages, or as a string of the pane does, and each has its own conditions.
// A place is a data-test, a class of the element the text is in (`.dlog-text`),
// or both (`dlog-entry.dlog-dim`).

'use strict';

const DAPPS = 'src/renderer/pages/scripts/dapps.js';
const DAPPS_HTML = 'src/renderer/pages/dapps.html';
const FILES = 'src/renderer/pages/scripts/files.js';
const FILES_HTML = 'src/renderer/pages/files.html';
const VIEW = 'src/renderer/pages/scripts/files-view.js';
const KIT = 'src/renderer/pages/scripts/dapps-page-kit.js';
const LOGVIEW = 'src/renderer/pages/scripts/dapp-log-view.js';
const PUBLISH = 'src/renderer/pages/scripts/publish.js';
const PUBLISH_HTML = 'src/renderer/pages/publish.html';
const AGENT = 'src/renderer/lib/agent-ui.js';
const HTML = 'src/renderer/index.html';
const CORE = 'src/main/dapps/core.js';

const at = (test, as = 'text') => ({ test, as });
const AS = { tip: 'tooltip', name: 'accessible name', hint: 'placeholder', ask: 'confirm' };

/**
 * A string of a page. `places` are where it is drawn: a data-test, or
 * `[data-test, how]` (`tip`, `name`, `hint`, `ask`, `alert`). They are the
 * entry's `in`, and what the catalogue says of it when no state shows it.
 */
function p(surface, id, text, source, when, places, more = {}) {
  const list = places.map((x) => (Array.isArray(x) ? x : [x, 'text']));
  return {
    id,
    text,
    source,
    when,
    surface: [surface].flat(),
    where: list.map(([test, as]) => at(test.replace(/^\..*$/, '') || undefined, AS[as] || as)),
    in: [...new Set(list.map(([test]) => test))],
    ...more,
  };
}

// The one form of a date and time (`format.time`): "2 Nov 2026 09:30", the
// same on every computer.
const DT = '\\d{1,2} [A-Z][a-z]{2} \\d{4} \\d{2}:\\d{2}';
const LOCALE = 'written as `format.time` gives (“2 Nov 2026 09:30”)';
const CLOCK = '\\d{2}:\\d{2}';
const SIZE = '[\\d.]+ (?:B|KB|MB|GB|TB)';

// -- the pages' closed screens (SPEC §10.7) --------------------------------------

const closed = (surface, html, tests, page) => [
  p(
    surface,
    `${surface}.locked.title`,
    'Locked',
    html,
    `${page} before the first unlock of a session: the title of the screen that stands in place of the page`,
    [tests.locked]
  ),
  p(surface, `${surface}.locked.text`, 'Unlock your identity to use dApps', html, 'under it', [
    tests.locked,
  ]),
  p(surface, `${surface}.locked.button`, 'Unlock', html, 'the button of that screen', [
    tests.unlock,
  ]),
  p(
    surface,
    `${surface}.identity.title`,
    'Identity needed',
    html,
    `${page} while no identity exists: the title of the screen that stands in place of the page`,
    [tests.identity]
  ),
  p(surface, `${surface}.identity.text`, 'Create an identity to use dApps', html, 'under it', [
    tests.identity,
  ]),
  p(surface, `${surface}.identity.button`, 'Create identity', html, 'the button of that screen', [
    tests.create,
  ]),
];

// -- freedom://dapps, the launcher (SPEC §10.3) ----------------------------------

const launcher = [
  ...closed(
    'launcher',
    DAPPS_HTML,
    {
      locked: 'dapps-page-unlock',
      unlock: 'dapps-page-unlock-btn',
      identity: 'dapps-page-identity',
      create: 'dapps-page-identity-btn',
    },
    'freedom://dapps and every page under it'
  ),
  p('launcher', 'launcher.title', 'dApps', DAPPS_HTML, 'the heading of freedom://dapps', [
    'dapps-launcher',
  ]),
  p(
    'launcher',
    'launcher.count',
    '{count} dApps',
    DAPPS,
    'under the heading: how many dApps are added, whatever the search shows (“1 dApp” for one)',
    ['dapps-count'],
    { composed: true, pattern: /^\d+ dApps?$/ }
  ),
  p('launcher', 'launcher.search', 'Search dApps…', DAPPS_HTML, 'the search field, while empty', [
    ['dapps-search', 'hint'],
  ]),
  p('launcher', 'launcher.search.name', 'Search dApps', DAPPS_HTML, 'the search field', [
    ['dapps-search', 'name'],
  ]),
  p('launcher', 'launcher.log', 'Log', DAPPS_HTML, 'the first button at the right of the toolbar', [
    'dapps-open-log',
  ]),
  p(
    'launcher',
    'launcher.log.name',
    'Activity log',
    DAPPS_HTML,
    'that button, to a screen reader',
    [['dapps-open-log', 'name']]
  ),
  p(
    'launcher',
    'launcher.files',
    'Files',
    DAPPS_HTML,
    'the second button at the right of the toolbar, and its accessible name',
    ['dapps-open-files', ['dapps-open-files', 'name']]
  ),
  p(
    'launcher',
    'launcher.empty',
    'No dApps yet',
    DAPPS,
    'in place of the tiles while no dApp is added',
    ['dapps-launcher']
  ),
  p(
    'launcher',
    'launcher.empty.search',
    'No dApp matches',
    DAPPS,
    'in place of the tiles when the search matches no dApp’s name or key',
    ['dapps-launcher']
  ),
  p(
    ['launcher', 'details'],
    'page.version',
    'v{version}',
    DAPPS,
    'the tag under a tile’s key, and the first tag under the key on the details page: the version the manifest gives; no tag when it gives none',
    ['dapp-tile-version', 'dapp-version'],
    { composed: true, pattern: /^v\d\S*$/ }
  ),
  p(
    ['launcher', 'details', 'files'],
    'page.no-api',
    'freedomAPI is unavailable on this page.',
    DAPPS,
    'the whole page, when its script runs where Freedom’s page API is missing (the file opened outside Freedom). Written again in files.js',
    ['dapps-launcher'],
    { where: [{ as: 'text' }] }
  ),
];

// -- freedom://dapps/<key>, the details page (SPEC §10.4) -------------------------

const COPIES = [
  ['key', 'Copy the key', 'the button after the key, at the head of About'],
  ['build', 'Copy the build reference', 'the button after Build'],
  ['signed-by', 'Copy the signing key', 'the button after Signed by'],
  [
    'feed-identity',
    'Copy the feed identity',
    'the button after Feed identity on the Swarm tile, when the dApp has one',
  ],
  ['account', 'Copy the account', 'the button after the account on the Wallet tile'],
].map(([id, text, what]) =>
  p(
    'details',
    `details.copy.${id}`,
    text,
    DAPPS,
    `tooltip and accessible name of ${what}; for 1.2 seconds after a click the button shows a check in place of its icon`,
    [
      ['dp-copy', 'tip'],
      ['dp-copy', 'name'],
    ]
  )
);

const TILES = [
  ['about', 'About', 'the first tile, always there'],
  ['safe', 'Safe', 'the tile of a dApp that holds something under Safe'],
  ['files', 'Files', 'the tile of a dApp that holds something under Files'],
  ['swarm', 'Swarm', 'the tile of a dApp that holds something under Swarm'],
  ['radicle', 'Radicle', 'the tile of a dApp that holds something under Radicle'],
  ['wallet', 'Wallet', 'the last tile, only while a wallet is connected to the dApp'],
].map(([id, text, what]) =>
  p(
    'details',
    `details.tile.${id}`,
    text,
    DAPPS,
    `the tag that heads ${what}. A provider’s tile is greyed while none of its permissions is switched on`,
    [`dapp-section-${id}`]
  )
);

const TERM = [
  'safe-key.dlog-dim',
  'swarm-feed.dlog-dim',
  'swarm-publish.dlog-dim',
  'radicle-seed.dlog-dim',
];

const details = [
  p('details', 'details.back', '← All dApps', DAPPS_HTML, 'the link over the page', ['dapp-back']),
  p(
    'details',
    'details.missing',
    'No such dApp',
    DAPPS_HTML,
    'in place of the page, when the key in the address is no added dApp’s',
    ['dapp-missing']
  ),
  ...TILES,
  p(
    'details',
    'details.signed',
    'signed',
    DAPPS,
    'the tag after the version, in green, when the build is signed by its author',
    ['dapp-signed']
  ),
  p('details', 'details.unsigned', 'unsigned', DAPPS, 'that tag, in red, when it is not', [
    'dapp-signed',
  ]),
  p(
    'details',
    'details.unsigned.tooltip',
    'This dApp is not signed by its author.',
    DAPPS,
    'the tooltip of the unsigned tag',
    [['dapp-signed', 'tip']]
  ),
  ...COPIES,
  p(
    'details',
    'details.pause',
    'Pause',
    DAPPS,
    'the first button of About, while the dApp is not paused; greyed while the dApp is blocked',
    ['dapp-pause']
  ),
  p('details', 'details.resume', 'Resume', DAPPS, 'that button, while the dApp is paused', [
    'dapp-pause',
  ]),
  p(
    'details',
    'details.launch',
    'Launch',
    DAPPS,
    'the second button of About; greyed while the dApp is blocked',
    ['dapp-launch']
  ),
  p(
    'details',
    'details.description',
    'Description',
    DAPPS,
    'the label of the manifest’s description, when it gives one',
    ['dapp-section-about']
  ),
  p('details', 'details.build', 'Build', DAPPS, 'the label of the build’s reference', [
    'dapp-build',
  ]),
  p(
    'details',
    'details.build.value',
    '{scheme}://{start}…{end}',
    DAPPS,
    'the build’s reference: its scheme, then its first 6 and last 4 characters; whole in the tooltip (as `scheme:reference`)',
    ['dapp-build'],
    { composed: true, pattern: /^[a-z0-9]+:\/\/\S{6}…\S{4}$/ }
  ),
  p(
    'details',
    'details.signed-by',
    'Signed by',
    DAPPS,
    'the label of the author’s signing key, on a signed build',
    ['dapp-signed-by']
  ),
  p(
    'details',
    'details.short',
    '{start}…{end}',
    KIT,
    'a long value cut short: its first 6 and last 4 characters (the signing key, the wallet’s account, the feed identity), whole in the tooltip',
    ['dapp-signed-by', 'wallet-account', 'swarm-identity'],
    { composed: true, pattern: /^\S{6}…\S{4}$/ }
  ),
  p('details', 'details.homepage', 'Homepage', DAPPS, 'the label of the manifest’s homepage', [
    'dapp-section-about',
  ]),
  p('details', 'details.source', 'Source', DAPPS, 'the label of the manifest’s source', [
    'dapp-section-about',
  ]),
  p(
    'details',
    'details.link.cut',
    '{start}…',
    KIT,
    'a homepage, a source or an author’s address longer than 28 characters (a `rad:` source: 16), without its scheme: its start, whole in the tooltip. An address Freedom does not open (SPEC §4.2: any scheme but https, bzz, ipfs, ipns, web3, rad, and http for a dev: dApp) is the same words as plain text, with the address as its tooltip, and no link',
    ['dapp-homepage', 'dapp-source', 'dapp-author-link'],
    { composed: true, pattern: /^\S{16,28}…$/ }
  ),
  p('details', 'details.author', 'Author', DAPPS, 'the label of the manifest’s author', [
    'dapp-author',
  ]),
  p(
    'details',
    'details.author.tooltip',
    "{url} · the dApp's own words",
    DAPPS,
    'the tooltip of the author’s name, when the manifest gives the author an address (“The dApp’s own words” alone when it gives none)',
    [
      ['dapp-author-link', 'tip'],
      ['dapp-author', 'tip'],
    ],
    { composed: true }
  ),
  p(
    'details',
    'details.min-spec',
    'Needs spec',
    DAPPS,
    'the label of a line of About, only when the manifest asks for a newer specification than this Freedom has',
    ['dapp-min-spec']
  ),
  p(
    'details',
    'details.min-spec.value',
    '{version} or newer',
    DAPPS,
    'the value of Needs spec',
    ['dapp-min-spec'],
    { composed: true }
  ),
  p(
    'details',
    'details.min-spec.tag',
    'newer than this Freedom',
    DAPPS,
    'the tag after that value',
    ['dapp-min-spec']
  ),
  p(
    'details',
    'details.release-note',
    'Release note',
    DAPPS,
    'the label of the approved build’s release note, when its manifest gives one (signed or not); the note’s address, when it gives one, is a link under the note, written whole (plain text, and no link, when Freedom does not open it, SPEC §4.2)',
    ['dapp-release-note']
  ),

  // The Safe tile (providers/safe.md §9.2).
  p(
    'details',
    'details.safe.keys',
    '{count} keys',
    DAPPS,
    'after the Safe’s size at the head of its tile (“1 key” for one)',
    ['safe-usage'],
    { composed: true, pattern: /^\d+ keys?$/ }
  ),
  p(
    'details',
    'details.safe.usage.tooltip',
    '{used} of {limit} · {count} of {max} keys',
    DAPPS,
    'the tooltip of that figure: the Safe’s size of its limit, and its keys of theirs',
    [['safe-usage', 'tip']],
    { composed: true, pattern: new RegExp(`^${SIZE} of ${SIZE} · \\d+ of \\d+ keys$`) }
  ),
  p(
    'details',
    'details.safe.unlock',
    'Unlock',
    DAPPS,
    'the button of the Safe tile while the identity is locked, in place of Export, Delete and the keys',
    ['safe-unlock']
  ),
  p(
    'details',
    'details.safe.export',
    'Export',
    DAPPS,
    'the first button of the Safe tile, while unlocked and the Safe holds a key',
    ['safe-export']
  ),
  p('details', 'details.safe.delete-all', 'Delete', DAPPS, 'the button after it, in red', [
    'safe-delete-all',
  ]),
  p(
    'details',
    'details.safe.delete-all.name',
    'Delete all',
    DAPPS,
    'tooltip and accessible name of that button',
    [
      ['safe-delete-all', 'tip'],
      ['safe-delete-all', 'name'],
    ]
  ),
  p(
    'details',
    'details.safe.delete-all.confirm',
    'Delete everything {name} keeps in its safe? This cannot be undone.',
    DAPPS,
    'the system’s confirm box after a click on that button',
    [['safe-delete-all', 'ask']]
  ),
  p(
    'details',
    'details.safe.damaged',
    'This safe is damaged and could not be opened.',
    DAPPS,
    'a line of the Safe tile, when the Safe’s file cannot be read',
    ['dapp-section-safe']
  ),
  p(
    'details',
    'details.safe.locked',
    'Unlock to view your Safe.',
    DAPPS,
    'in the box of keys while the identity is locked and the Safe holds a key',
    ['safe-term']
  ),
  p(
    'details',
    'details.safe.key.tooltip',
    '{key} · changed {time}',
    DAPPS,
    `the tooltip of a key’s name: the name whole, and when its value last changed, ${LOCALE}`,
    [['safe-key', 'tip']],
    { composed: true, pattern: new RegExp(`^.+ · changed ${DT}$`, 's') }
  ),
  p(
    'details',
    'details.safe.kind',
    '{kind}',
    'src/main/dapps/safe-service.js',
    'the second column of a key’s line: what its value is, `json` or `bytes`',
    ['safe-key.dlog-dim'],
    { composed: true, pattern: /^(json|bytes)$/ }
  ),
  p(
    'details',
    'details.term.open',
    '[',
    DAPPS,
    'before the actions that end a line of a tile’s box',
    TERM,
    {
      composed: true,
    }
  ),
  p('details', 'details.term.between', '|', DAPPS, 'between two of those actions', TERM, {
    composed: true,
  }),
  p('details', 'details.term.close', ']', DAPPS, 'after them', TERM, { composed: true }),
  p(
    'details',
    'details.term.copy',
    'copy',
    DAPPS,
    'the first action of a line: of a Safe key, of a feed or a publish on the Swarm tile, of a repository on the Radicle tile',
    ['safe-copy', 'swarm-copy', 'radicle-seed-copy']
  ),
  p(
    'details',
    'details.term.copied',
    'copied',
    DAPPS,
    'in place of “copy” for 1.2 seconds after the value was put on the clipboard',
    ['safe-copy', 'swarm-copy', 'radicle-seed-copy']
  ),
  p(
    'details',
    'details.safe.copy.name',
    'Copy the value of {key}',
    DAPPS,
    'the accessible name of a key’s copy',
    [['safe-copy', 'name']]
  ),
  p('details', 'details.safe.delete', 'delete', DAPPS, 'the second action of a key’s line', [
    'safe-delete',
  ]),
  p(
    'details',
    'details.safe.delete.confirm',
    'Delete {key}? This cannot be undone.',
    DAPPS,
    'the system’s confirm box after a click on a key’s delete',
    [['safe-delete', 'ask']]
  ),
  p(
    'details',
    'details.safe.delete.name',
    'Delete {key}',
    DAPPS,
    'the accessible name of a key’s delete',
    [['safe-delete', 'name']]
  ),
  p(
    'details',
    'details.safe.held',
    'Previous build',
    DAPPS,
    'the title of a row under the Safe’s keys: the Safe a build left when the dApp was re-added after a signing-key change',
    ['safe-held']
  ),
  p(
    'details',
    'details.safe.held.facts',
    '{size} · {count} keys · set aside {time}',
    DAPPS,
    `under that title (“1 key” for one); the time ${LOCALE}`,
    ['safe-held'],
    { composed: true, pattern: new RegExp(`^${SIZE} · \\d+ keys? · set aside ${DT}$`) }
  ),
  p('details', 'details.safe.held.export', 'Export', DAPPS, 'the first button of that row', [
    'safe-held-export',
  ]),
  p(
    'details',
    'details.safe.held.delete',
    'Delete',
    DAPPS,
    'the second button of that row, in red',
    ['safe-held-delete']
  ),
  p(
    'details',
    'details.safe.held.confirm',
    'Delete the safe of the previous build? This cannot be undone.',
    DAPPS,
    'the system’s confirm box after a click on that Delete',
    [['safe-held-delete', 'ask']]
  ),
  p(
    'details',
    'details.safe.previous',
    'From a previous identity',
    DAPPS,
    'the title of a row under the Safe’s keys: what the dApp’s Safe holds that another recovery phrase encrypted',
    ['safe-previous']
  ),
  p(
    'details',
    'details.safe.previous.facts',
    '{size} · unreadable unless that recovery phrase is imported again',
    DAPPS,
    'under that title',
    ['safe-previous'],
    { composed: true }
  ),
  p('details', 'details.safe.previous.delete', 'Delete', DAPPS, 'the button of that row, in red', [
    'safe-previous-delete',
  ]),
  p(
    'details',
    'details.safe.previous.confirm',
    'Delete what a previous identity left of this safe? This cannot be undone.',
    DAPPS,
    'the system’s confirm box after a click on that Delete',
    [['safe-previous-delete', 'ask']]
  ),

  // The Files tile (providers/files.md §9.2, §8.8).
  p(
    'details',
    'details.files.of',
    'of {size}',
    DAPPS,
    'after the size of the dApp’s files at the head of the Files tile: its storage allowance, in a field with two arrows',
    ['files-usage'],
    { composed: true }
  ),
  p(
    'details',
    'details.files.allowance.name',
    'Storage allowance',
    DAPPS,
    'the accessible name of that field',
    [['dapp-allowance', 'name']]
  ),
  p(
    'details',
    'details.files.allowance.tooltip',
    'Covers its files of both marks. Total dApp storage is {size}, set in the dApps pane. Lowering it deletes nothing.',
    DAPPS,
    'the tooltip of that field',
    [['dapp-allowance', 'tip']]
  ),
  p(
    'details',
    'details.files.allowance.up',
    'Raise the allowance to {size}',
    DAPPS,
    'the accessible name of the upper arrow: the next larger of 1, 2, 4 and 8 GB, never above Total dApp storage',
    [['dapp-allowance-up', 'name']],
    { composed: true }
  ),
  p(
    'details',
    'details.files.allowance.up.none',
    'Raise the allowance',
    DAPPS,
    'that name when there is no larger figure (the arrow is greyed)',
    [['dapp-allowance-up', 'name']]
  ),
  p(
    'details',
    'details.files.allowance.down',
    'Lower the allowance to {size}',
    DAPPS,
    'the accessible name of the lower arrow: the next smaller of those figures',
    [['dapp-allowance-down', 'name']],
    { composed: true }
  ),
  p(
    'details',
    'details.files.allowance.down.none',
    'Lower the allowance',
    DAPPS,
    'that name when there is no smaller figure (the arrow is greyed)',
    [['dapp-allowance-down', 'name']]
  ),
  p(
    'details',
    'details.files.count',
    '{count} files',
    DAPPS,
    'under the meter: the dApp’s files of both marks, a link to freedom://files filtered to them (“1 file” for one)',
    ['files-open-explorer'],
    { composed: true, pattern: /^\d+ files?$/ }
  ),
  p(
    'details',
    'details.files.count.tooltip',
    'freedom://files/author/{key}',
    DAPPS,
    'the tooltip of that link: where it goes, the key percent-encoded',
    [['files-open-explorer', 'tip']],
    { composed: true }
  ),
  p(
    'details',
    'details.files.held',
    '· previous build {size}',
    DAPPS,
    'after that link, when a build before a signing-key change left private files',
    ['files-counts'],
    { composed: true }
  ),

  // The Swarm tile (providers/swarm.md §9.2).
  p(
    'details',
    'details.swarm.published',
    'Published',
    DAPPS,
    'the label of the first line of the Swarm tile: how many publishes, a link to freedom://publish',
    ['dapp-section-swarm']
  ),
  p(
    'details',
    'details.swarm.published.tooltip',
    'freedom://publish',
    DAPPS,
    'the tooltip of that figure',
    [['swarm-published', 'tip']]
  ),
  p(
    'details',
    'details.swarm.postage',
    'Postage used',
    DAPPS,
    'the label of the second line: the size of what the dApp published',
    ['swarm-postage']
  ),
  p('details', 'details.swarm.identity', 'Feed identity', DAPPS, 'the label of the third line', [
    'swarm-identity',
  ]),
  p(
    'details',
    'details.none',
    '-',
    DAPPS,
    'a value there is none of: Feed identity with no identity (or with one that has no feed yet, while the vault is locked), Seeded with no repository, the size of a publish whose size is unknown',
    ['swarm-identity', 'radicle-seeded', 'swarm-publish.dlog-dim'],
    { composed: true }
  ),
  p(
    'details',
    'details.swarm.identity.tooltip',
    '{address} · {mode} ({label})',
    DAPPS,
    'the tooltip of the feed identity: the address whole, then how the identity is kept and, in brackets, its label, each when known',
    [['swarm-identity', 'tip']],
    { composed: true, pattern: /^0x[0-9a-fA-F]{40}( · .+)?$/ }
  ),
  p(
    'details',
    'details.swarm.feed',
    'feed',
    DAPPS,
    'after a feed’s name, on its line of the Swarm tile’s box (a feed is listed once it points at something)',
    ['swarm-feed.dlog-dim']
  ),
  p(
    'details',
    'details.swarm.feed.tooltip',
    '{name} · {reference}',
    DAPPS,
    'the tooltip of a feed’s name: the name, and what it points at now',
    [['swarm-feed', 'tip']],
    { composed: true, pattern: /^.+ · [0-9a-f]{64}$/ }
  ),
  p(
    'details',
    'details.swarm.publish',
    '{start}…{end}',
    KIT,
    'a publish, on its line of the Swarm tile’s box: the first 8 and last 4 characters of its reference, whole in the tooltip; its size after it',
    ['swarm-publish'],
    { composed: true, pattern: /^[0-9a-f]{8}…[0-9a-f]{4}$/ }
  ),
  p(
    'details',
    'details.swarm.copy.feed',
    'Copy the feed’s address',
    DAPPS,
    'the accessible name of a feed’s copy',
    [['swarm-copy', 'name']],
    { composed: true }
  ),
  p(
    'details',
    'details.swarm.copy.reference',
    'Copy the reference',
    DAPPS,
    'the accessible name of a publish’s copy',
    [['swarm-copy', 'name']],
    { composed: true }
  ),
  p(
    'details',
    'details.swarm.view',
    'view',
    DAPPS,
    'the second action of a feed’s or a publish’s line',
    ['swarm-view']
  ),
  p(
    'details',
    'details.swarm.view.tooltip',
    'bzz://{reference}/',
    DAPPS,
    'the tooltip of view: the address it opens in a new tab',
    [['swarm-view', 'tip']],
    { composed: true }
  ),

  // The Radicle tile (providers/radicle.md §9.2).
  p(
    'details',
    'details.radicle.seeded',
    'Seeded',
    DAPPS,
    'the label of the first line of the Radicle tile: how many repositories the dApp seeded',
    ['radicle-seeded']
  ),
  p(
    'details',
    'details.radicle.seed',
    '{start}…{end}',
    KIT,
    'a repository the dApp seeded, on its line of the Radicle tile’s box: the first 14 and last 4 characters of its id, whole in the tooltip',
    ['radicle-seed'],
    { composed: true, pattern: /^rad:\S{10}…\S{4}$/ }
  ),
  p(
    'details',
    'details.radicle.copy.name',
    'Copy the repository id',
    DAPPS,
    'the accessible name of a repository’s copy',
    [['radicle-seed-copy', 'name']]
  ),
  p(
    'details',
    'details.radicle.unseed',
    'unseed',
    DAPPS,
    'the second action of a repository’s line',
    ['radicle-seed-unseed']
  ),
  p(
    'details',
    'details.radicle.unseed.name',
    'Unseed {rid}',
    DAPPS,
    'the accessible name of unseed',
    [['radicle-seed-unseed', 'name']]
  ),

  // The Wallet tile (SPEC §6.14).
  p(
    'details',
    'details.wallet.chain',
    '{chain}',
    DAPPS,
    'the tooltip of the account, and the alternative text of the icon before it: the chain’s name as Freedom’s list of chains has it',
    [
      ['wallet-account', 'tip'],
      ['wallet-account', 'alternative text'],
    ],
    { composed: true, pattern: /^[A-Z][A-Za-z]+( [A-Za-z]+)*$/ }
  ),
  p(
    'details',
    'details.wallet.chain.unknown',
    'chain {id}',
    DAPPS,
    'that tooltip for a chain the list does not name',
    [['wallet-account', 'tip']]
  ),
  p(
    'details',
    'details.wallet.index',
    'Wallet #{number}',
    DAPPS,
    'in place of the account, when the connection holds a wallet’s number and no address',
    ['wallet-account'],
    { composed: true, pattern: /^Wallet #\d+$/ }
  ),
  p(
    'details',
    'details.wallet.disconnect',
    'Disconnect',
    DAPPS,
    'the button of the Wallet tile, in red',
    ['wallet-disconnect']
  ),

  // Permissions.
  p(
    'details',
    'details.permissions',
    'Permissions',
    DAPPS_HTML,
    'the heading of the first list at the right',
    ['dapp-section-permissions']
  ),
  p(
    'details',
    'details.permissions.none',
    'No permissions granted',
    DAPPS_HTML,
    'in place of the list, for a dApp that was granted no permission and may ask for none',
    ['dapp-section-permissions']
  ),
  p(
    'details',
    'details.permission.auto',
    'Auto-approve',
    DAPPS,
    'the checkbox of a permission that can be auto-approved, and its accessible name; greyed while the permission is off',
    ['.dp-check', ['cap-auto', 'name']],
    { where: [at('cap-auto'), at('cap-auto', 'accessible name')] }
  ),
  p(
    'details',
    'details.permission.switch',
    '{permission}: allowed',
    DAPPS,
    'the accessible name of a permission’s switch: the permission’s consent string, then “: allowed”',
    [['cap-switch', 'name']],
    { composed: true }
  ),
  p(
    'details',
    'details.permission.info',
    'i',
    DAPPS,
    'the round button after a permission that has a note',
    ['cap-info'],
    { composed: true }
  ),
  p(
    'details',
    'details.permission.info.name',
    'About this permission',
    DAPPS,
    'the accessible name of that button',
    [['cap-info', 'name']]
  ),

  // Activity log.
  p(
    'details',
    'details.activity',
    'Activity log',
    DAPPS_HTML,
    'the heading of the second list at the right',
    ['dapp-section-activity']
  ),
  p(
    'details',
    'details.activity.history',
    'History',
    DAPPS_HTML,
    'the link at the right of that heading',
    ['dapp-open-log']
  ),
  p(
    'details',
    'details.activity.visit',
    'Visit',
    DAPPS,
    'the label of every line of the activity log, in place of the dApp’s name',
    ['.dlog-label']
  ),
  p(
    'details',
    'details.activity.none',
    'No activity yet',
    DAPPS,
    'in the box, for a dApp with no visit kept',
    ['dapp-activity']
  ),

  // The note over the lists, while a notice waits on the dApp's tab.
  p(
    'details',
    'details.pending.update',
    "Update waiting: v{from} → v{to}. Review it in the dApps pane on the dApp's tab.",
    DAPPS,
    'the note over Permissions while an update waits',
    ['dapp-pending'],
    { composed: true }
  ),
  p(
    'details',
    'details.pending.key-change',
    'The signing key changed. Re-add or remove the dApp from the dApps pane.',
    DAPPS,
    'that note while Signing key changed waits',
    ['dapp-pending']
  ),
  p(
    'details',
    'details.pending.blocked',
    'The current build has no valid manifest; calls are blocked until a valid build is approved.',
    DAPPS,
    'that note while the latest build’s manifest is missing or invalid; Pause, Launch, the Permissions list and Agent control are then greyed',
    ['dapp-pending']
  ),

  // Settings.
  p(
    'details',
    'details.settings',
    'Settings',
    DAPPS_HTML,
    'the heading of the third list at the right',
    ['dapp-section-settings']
  ),
  p(
    'details',
    'details.export.title',
    'Export this dApp’s data',
    DAPPS_HTML,
    'the second row of Settings',
    ['dapp-export-row']
  ),
  p(
    'details',
    'details.export.help',
    'Its Safe and its files, private and shared, in one folder.',
    DAPPS_HTML,
    'under it',
    ['dapp-export-row']
  ),
  p('details', 'details.export', 'Export', DAPPS, 'the button of that row', ['dapp-export']),
  p('details', 'details.remove.title', 'Remove this dApp', DAPPS_HTML, 'the last row of Settings', [
    'dapp-section-remove',
  ]),
  p(
    'details',
    'details.remove.help',
    'Deletes its permissions and data. Its log entries stay.',
    DAPPS_HTML,
    'under it',
    ['dapp-section-remove']
  ),
  p('details', 'details.remove', 'Remove', DAPPS, 'the button of that row, in red', [
    'dapp-remove',
  ]),
];

// -- freedom://files (SPEC §10.5; providers/files.md §9.1) ------------------------

// An entry's row, by what the entry is: a file of Files, a previous build's file, a Swarm entry, a repository.
const ROWS = ['files-row', 'files-held-row', 'files-pin-row', 'files-repo-row'];
const tips = (tests) => tests.flatMap((test) => [[test, 'tip']]);
const named = (tests) =>
  tests.flatMap((test) => [
    [test, 'tip'],
    [test, 'name'],
  ]);

const KINDS = [
  ['folder', 'Repository', 'a repository the Radicle node seeds'],
  ['image', 'Image', 'an image'],
  ['video', 'Video', 'a video'],
  ['audio', 'Audio', 'a sound'],
  ['pdf', 'PDF', 'a PDF'],
  ['archive', 'Archive', 'an archive'],
  ['code', 'Code', 'code or data (JSON, HTML, a script)'],
  ['text', 'Document', 'text'],
  ['sheet', 'Spreadsheet', 'a table (CSV, a spreadsheet)'],
  ['file', 'File', 'any other type'],
].map(([id, text, what]) =>
  p(
    'files',
    `files.kind.${id}`,
    text,
    KIT,
    `tooltip and accessible name of the icon at the start of an entry’s row: ${what}, by the entry’s type and, failing that, its name`,
    named(ROWS)
  )
);

const COLUMNS = ['Name', 'Author', 'Location', 'Added', 'Size'].map((text) =>
  p(
    'files',
    `files.column.${text.toLowerCase()}`,
    text,
    FILES,
    'a heading of the list, a button that sorts by its column',
    ['files-sort']
  )
);

const files = [
  ...closed(
    'files',
    FILES_HTML,
    {
      locked: 'files-page-unlock',
      unlock: 'files-unlock',
      identity: 'files-page-identity',
      create: 'files-page-identity-btn',
    },
    'freedom://files'
  ),
  p('files', 'files.title', 'Files', FILES_HTML, 'the heading of freedom://files', ['files-page']),
  p(
    'files',
    'files.usage',
    '{count} files · {used} of {size}',
    FILES,
    'under the heading: the files of the pool (“1 file” for one), their size, and Total dApp storage. Repositories are not counted',
    ['files-usage'],
    { composed: true, pattern: new RegExp(`^\\d+ files? · ${SIZE} of ${SIZE}$`) }
  ),
  p(
    'files',
    'files.usage.dev',
    '{count} files · {size}',
    FILES,
    'beside it after a DEV tag, when the development pool holds a file: its files and their size',
    ['files-dev-usage'],
    { composed: true, pattern: new RegExp(`^\\d+ files? · ${SIZE}$`) }
  ),
  p(
    'files',
    'files.damaged',
    'The files store is damaged and could not be opened.',
    FILES,
    'a note over the toolbar when the store’s file cannot be read; Add is then greyed',
    ['files-identity-notice']
  ),
  p('files', 'files.search', 'Search files…', FILES_HTML, 'the search field, while empty', [
    ['files-search', 'hint'],
  ]),
  p('files', 'files.search.name', 'Search files', FILES_HTML, 'the search field', [
    ['files-search', 'name'],
  ]),
  p(
    'files',
    'files.filter',
    'Filter',
    FILES,
    'the word on the filter’s button, before what is chosen',
    ['files-filter']
  ),
  p(
    'files',
    'files.filter.all',
    'All',
    FILES,
    'on the filter’s button while nothing is chosen, and the first line of its menu',
    ['files-filter', 'files-filter-option']
  ),
  p(
    'files',
    'files.filter.both',
    '{author} · {location}',
    FILES,
    'on the filter’s button when an author and a location are both chosen (one alone reads as its line of the menu does)',
    ['files-filter.v'],
    { composed: true, pattern: /^.+ · .+$/, where: [at('files-filter')] }
  ),
  p(
    'files',
    'files.filter.author',
    'Author',
    FILES,
    'the small heading over the authors in the filter’s menu, when the list has a file; also the accessible name of that group',
    ['.dp-menu-h', '.dp-menu-group'],
    { where: [at('files-filter-option')] }
  ),
  p(
    'files',
    'files.filter.location',
    'Location',
    FILES,
    'the small heading over the locations in the filter’s menu; also the accessible name of that group',
    ['.dp-menu-h', '.dp-menu-group'],
    { where: [at('files-filter-option')] }
  ),
  p(
    'files',
    'files.place.private',
    'Files (private)',
    VIEW,
    'in the filter’s menu: the private files of dApps, and the files a previous build left. Also tooltip and accessible name of the icon of a dApp’s folder',
    ['files-filter-option', 'files-filter', ...named(['files-folder'])]
  ),
  p(
    'files',
    'files.place.swarm',
    'Swarm',
    VIEW,
    'the name of the Swarm node’s folder, and tooltip and accessible name of its icon. In the filter’s menu: what the Swarm node holds, and the files of Files it holds a copy of',
    ['files-filter-option', 'files-filter', 'files-folder', ...named(['files-folder'])]
  ),
  p(
    'files',
    'files.place.radicle',
    'Radicle',
    VIEW,
    'the name of the Radicle node’s folder, and tooltip and accessible name of its icon. In the filter’s menu: the repositories the Radicle node seeds',
    ['files-filter-option', 'files-filter', 'files-folder', ...named(['files-folder'])]
  ),
  p(
    'files',
    'files.place.shared',
    'Files (shared)',
    VIEW,
    'in the filter’s menu: the files in Shared',
    ['files-filter-option', 'files-filter']
  ),
  p(
    'files',
    'files.folder.shared',
    'Shared',
    VIEW,
    'the name of the first folder, which holds every shared file; also tooltip and accessible name of its icon',
    ['files-folder', ...named(['files-folder'])]
  ),
  p(
    'files',
    'files.folder.held',
    '{dApp} (previous build)',
    VIEW,
    'the name of the folder at the end of a dApp’s folder: the private files a build left when its dApp was re-added after a signing-key change. While the dApp is added the name is a link to its details page',
    ['files-folder', 'files-folder-link'],
    { composed: true, pattern: /^.+ \(previous build\)$/ }
  ),
  p(
    'files',
    'files.folder.held.icon',
    'Previous build',
    KIT,
    'tooltip and accessible name of that folder’s icon',
    named(['files-folder'])
  ),
  p(
    'files',
    'files.folder.open',
    'Open {name}',
    FILES,
    'the accessible name of the arrow at the start of a closed folder’s row (the whole row opens the folder)',
    [['files-folder-twist', 'name']],
    { composed: true, pattern: /^Open .+$/ }
  ),
  p(
    'files',
    'files.folder.close',
    'Close {name}',
    FILES,
    'its accessible name while the folder is open',
    [['files-folder-twist', 'name']],
    { composed: true, pattern: /^Close .+$/ }
  ),
  p(
    'files',
    'files.folder.empty',
    'Empty',
    FILES,
    'the one line of an open folder of a node that runs and holds nothing, and of a dApp’s folder with nothing in it',
    ['files-folder-note']
  ),
  p(
    'files',
    'files.node.swarm.off',
    'Swarm node is not running',
    VIEW,
    'the one line of the Swarm folder, open, while the node does not run or Swarm is switched off. For that time also tooltip and accessible name of the dimmed Swarm icon in the Location of a file Freedom itself published',
    ['files-folder-note', ...named(['files-location-cell'])]
  ),
  p(
    'files',
    'files.node.radicle.off',
    'Radicle node is not running',
    VIEW,
    'the one line of the Radicle folder, open, while the node does not run or Radicle is switched off',
    ['files-folder-note']
  ),
  p('files', 'files.add', 'Add', FILES_HTML, 'the first button at the right of the toolbar', [
    'files-add',
  ]),
  p(
    'files',
    'files.add.errors',
    '{file}: {reason}',
    FILES,
    'the system’s alert box after Add, a line for each file that could not be added',
    [['files-add', 'alert']],
    { composed: true }
  ),
  p(
    'files',
    'files.export',
    'Export',
    FILES_HTML,
    'the second button at the right of the toolbar',
    ['files-export']
  ),
  p(
    'files',
    'files.export.all',
    'All {count} files',
    FILES,
    'the first line of Export’s menu (“All 1 file” for one)',
    ['files-export-choice'],
    { composed: true, pattern: /^All \d+ files?$/ }
  ),
  p(
    'files',
    'files.export.shown',
    'The {count} files shown',
    FILES,
    'the second line of Export’s menu, when the filter or the search shows fewer files than there are (“The 1 file shown” for one)',
    ['files-export-choice'],
    { composed: true, pattern: /^The \d+ files? shown$/ }
  ),
  ...COLUMNS,
  p(
    'files',
    'files.sort.up',
    '↑',
    FILES,
    'after the heading the list is sorted by, ascending',
    ['.dp-sort'],
    { composed: true, where: [at('files-sort')] }
  ),
  p(
    'files',
    'files.sort.down',
    '↓',
    FILES,
    'after the heading the list is sorted by, descending',
    ['.dp-sort'],
    { composed: true, where: [at('files-sort')] }
  ),
  p('files', 'files.column.kind', 'Type', FILES, 'the accessible name of the column of icons', [
    ['files-list', 'name'],
  ]),
  p('files', 'files.column.actions', 'Actions', FILES, 'the accessible name of the last column', [
    ['files-list', 'name'],
  ]),
  ...KINDS,
  p(
    'files',
    'files.facts.type-unknown',
    'unknown type',
    FILES,
    'the first line of the tooltip of a file’s name, for a file with no type (its type otherwise)',
    tips(['files-row', 'files-held-row'])
  ),
  p('files', 'files.facts.cid', 'CID {cid}', FILES, 'the second line of that tooltip', [
    ['files-row', 'tip'],
  ]),
  p(
    'files',
    'files.facts.added',
    'Added {time}',
    FILES,
    `a line of that tooltip: when the file was added, ${LOCALE}`,
    tips(['files-row', 'files-held-row']),
    { pattern: new RegExp(`^Added ${DT}$`) }
  ),
  p(
    'files',
    'files.facts.modified',
    'Modified {time}',
    FILES,
    'the fourth line: when it last changed',
    [['files-row', 'tip']],
    { pattern: new RegExp(`^Modified ${DT}$`) }
  ),
  p(
    'files',
    'files.facts.verified',
    '{provider} {reference} (verified by Freedom)',
    FILES,
    'a line for each place the file is published to, when Freedom made or checked the publication',
    [['files-row', 'tip']],
    { composed: true, pattern: /^(Swarm|Radicle) \S+ \(verified by Freedom\)$/ }
  ),
  p(
    'files',
    'files.facts.reported',
    '{provider} {reference} (dApp-reported)',
    FILES,
    'that line when the dApp said so and Freedom did not check',
    [['files-row', 'tip']],
    { composed: true, pattern: /^(Swarm|Radicle) \S+ \(dApp-reported\)$/ }
  ),
  p(
    'files',
    'files.added.tooltip',
    '{time}',
    FILES,
    `the tooltip of a row’s date: when the entry was added, ${LOCALE}`,
    tips(ROWS.map((test) => `${test}.dim`)),
    {
      composed: true,
      pattern: new RegExp(`^${DT}$`),
      where: ROWS.map((test) => at(test, 'tooltip')),
    }
  ),
  p(
    'files',
    'files.added',
    '{day} {month}',
    FILES,
    'the Added column: the day and the month’s first three letters (“2 Nov”), with the year once it is another year’s. Empty for a node entry Freedom has no record of',
    ROWS.map((test) => `${test}.dim`),
    {
      composed: true,
      pattern: /^\d{1,2} [A-Z][a-z]{2}( \d{4})?$/,
      where: ROWS.map((test) => at(test)),
    }
  ),
  p(
    'files',
    'files.author.user',
    'User',
    VIEW,
    'the Author column of what the user added, published or seeded, and of a node entry Freedom has no record of; the user’s line in the filter’s menu',
    ['.dp-who-word', 'files-filter-option', 'files-filter'],
    { where: [at('files-author-cell'), at('files-filter-option'), at('files-filter')] }
  ),
  p(
    'files',
    'files.author.agent.word',
    'Agent',
    VIEW,
    'the Author column of what Freedom Agent added or published; its line in the filter’s menu',
    ['.dp-who-word', 'files-filter-option', 'files-filter'],
    { where: [at('files-author-cell'), at('files-filter-option'), at('files-filter')] }
  ),
  p(
    'files',
    'files.author.dapp',
    'dApp',
    VIEW,
    'the Author column of a dApp’s file, Swarm entry or repository (a dApp’s folder has no Author: its name is the link); who it is, is its tooltip. With the dApp’s own icon it is a link to the details page. With a grey bin (a dApp the user removed) or a grey question mark (a site that published and was never added) it is no link',
    ['.dp-who-word'],
    { where: [at('files-author-link'), at('files-author-cell')] }
  ),
  p(
    'files',
    'files.author.dev',
    '{name} (DEV)',
    VIEW,
    'tooltip and accessible name of the Author of a `dev:` dApp’s entry, and of the name of its folder and of its previous build’s folder (the name alone for any other added dApp)',
    named(['files-author-link', 'files-folder-link']),
    { composed: true, pattern: /^.+ \(DEV\)$/ }
  ),
  p(
    'files',
    'files.author.removed',
    '{name} (removed)',
    VIEW,
    'the tooltip of the Author of an entry of a dApp the user removed: its last name, or its key where none is kept. Also that dApp’s line in the filter’s menu',
    [...tips(['files-author-cell']), 'files-filter-option', 'files-filter'],
    { composed: true, pattern: /^.+ \(removed\)$/ }
  ),
  p(
    'files',
    'files.author.unknown',
    '{address} (not added)',
    VIEW,
    'the tooltip of the Author of a Swarm entry a site published, or of a repository a site asked to seed, where the site was never added as a dApp: the site’s address. Also that site’s line in the filter’s menu',
    [...tips(['files-author-cell']), 'files-filter-option', 'files-filter'],
    { composed: true, pattern: /^.+ \(not added\)$/ }
  ),
  p(
    'files',
    'files.author.outside',
    'Added outside Freedom',
    VIEW,
    'the tooltip of the Author (User) of a node entry Freedom has no record of: a pin or a seeded repository put on the node by other means',
    tips(['files-author-cell'])
  ),
  p(
    'files',
    'files.author.also',
    'Also: {names}',
    VIEW,
    'a further line of the Author tooltip of a Swarm entry several publishes made: the others, by name',
    tips(['files-author-cell', 'files-author-link']),
    { composed: true, pattern: /^Also: .+$/ }
  ),
  p(
    'files',
    'files.tag.held',
    'previous build',
    FILES,
    'after the name of a previous build’s file in the flat list, muted',
    ['files-row-tag']
  ),
  p(
    'files',
    'files.kind.folder-of-files',
    'Folder',
    FILES,
    'tooltip and accessible name of the icon at the start of a Swarm entry that is a folder of files',
    named(['files-pin-row'])
  ),
  p(
    'files',
    'files.pin.address',
    'bzz://{reference}/',
    FILES,
    'the tooltip of a Swarm entry’s name: its address',
    tips(['files-pin-row']),
    { composed: true, pattern: /^bzz:\/\/[0-9a-f]{64}\/$/ }
  ),
  p(
    'files',
    'files.location.swarm',
    'On Swarm',
    VIEW,
    'tooltip and accessible name of the Swarm icon in Location: the Swarm node holds the entry now (a Swarm entry; a file of Files whose publication Freedom verified and the node still pins)',
    named(['files-location-cell'])
  ),
  p(
    'files',
    'files.location.radicle',
    'On Radicle',
    VIEW,
    'tooltip and accessible name of the Radicle icon in a repository’s Location',
    named(['files-location-cell'])
  ),
  p('files', 'files.more', 'Actions', FILES, 'the tooltip of a row’s three dots', [
    ['files-more', 'tip'],
  ]),
  p(
    'files',
    'files.more.name',
    'Actions for {name}',
    FILES,
    'the accessible name of a row’s three dots',
    [['files-more', 'name']]
  ),
  p(
    'files',
    'files.more.copied',
    'Copied',
    FILES,
    'the tooltip of a row’s button for 1.2 seconds after Copy, while it shows a check in place of the dots',
    [['files-more', 'tip']]
  ),
  p(
    'files',
    'files.more.copied.name',
    '{name} copied',
    FILES,
    'its accessible name for that time',
    [['files-more', 'name']]
  ),
  p(
    'files',
    'files.menu.publish',
    'Publish to Swarm',
    FILES,
    'the first line of the menu of a file in Shared, while the Swarm node runs and does not already hold the file',
    ['files-row-publish']
  ),
  p(
    'files',
    'files.menu.to-shared',
    'Copy to Shared',
    FILES,
    'a line of the menu of a dApp’s private file, of a previous build’s file, and of a Swarm entry that is one file with no copy in Shared yet',
    ['files-row-to-shared']
  ),
  p(
    'files',
    'files.menu.export',
    'Export',
    FILES,
    'a line of the menu of a previous build’s file',
    ['files-row-export']
  ),
  p(
    'files',
    'files.menu.copy',
    'Copy',
    FILES,
    'a line of an entry’s menu: a file goes on the clipboard as a file; a Swarm entry’s address and a repository’s id, as text',
    ['files-row-copy']
  ),
  p(
    'files',
    'files.menu.open',
    'Open',
    FILES,
    'the first line of the menu of a Swarm entry and of a repository',
    ['files-row-open']
  ),
  p(
    'files',
    'files.menu.delete',
    'Delete',
    FILES,
    'the last line of a row’s menu, in red, after a rule',
    ['files-row-delete']
  ),
  p(
    'files',
    'files.delete.confirm',
    'Delete {name}? This cannot be undone.',
    FILES,
    'the system’s confirm box after Delete in the menu of a private file',
    [['files-row-delete', 'ask']]
  ),
  p(
    'files',
    'files.delete.confirm.shared',
    'Delete {name}? This cannot be undone. dApps reading a shared file will see it disappear.',
    FILES,
    'that box for a shared file',
    [['files-row-delete', 'ask']],
    { composed: true }
  ),
  p(
    'files',
    'files.delete.confirm.tied',
    'Delete {name}? This cannot be undone. dApps reading a shared file will see it disappear. The copy on your Swarm node stays.',
    FILES,
    'that box for a shared file the Swarm node holds a copy of',
    [['files-row-delete', 'ask']],
    { composed: true }
  ),
  p(
    'files',
    'files.pin.delete.confirm',
    'Delete {name}? This removes it from your Swarm node. It stays on the Swarm network until its postage runs out.',
    FILES,
    'that box for a Swarm entry',
    [['files-row-delete', 'ask']]
  ),
  p(
    'files',
    'files.pin.delete.failed',
    'It is still on your Swarm node: the node could not remove it. Is the Swarm node running?',
    FILES,
    'the system’s alert box when the node did not remove the entry',
    [['files-row-delete', 'alert']]
  ),
  p(
    'files',
    'files.unseed.confirm',
    'Delete {name}? This unseeds the repository on this node.',
    FILES,
    'that box for a repository',
    [['files-row-delete', 'ask']]
  ),
  p(
    'files',
    'files.unseed.failed',
    'The repository is still seeded: Radicle could not unseed it. Is the Radicle node running?',
    FILES,
    'the system’s alert box when the node did not unseed the repository',
    [['files-row-delete', 'alert']]
  ),
  p(
    'files',
    'files.copy.repository.failed',
    'The repository’s id could not be put on the clipboard.',
    FILES,
    'the system’s alert box when Copy of a repository fails',
    [['files-row-copy', 'alert']]
  ),
  p(
    'files',
    'files.copy.address.failed',
    'The address could not be put on the clipboard.',
    FILES,
    'the system’s alert box when Copy of a Swarm entry fails',
    [['files-row-copy', 'alert']]
  ),
  p(
    'files',
    'files.refused.development',
    'A file of the development realm is not copied to Shared.',
    FILES,
    'the system’s alert box after Copy to Shared, were it asked for a file of a `dev:` dApp (the menu does not offer it)',
    [['files-row-to-shared', 'alert']]
  ),
  p(
    'files',
    'files.refused.private',
    'A private file is not published to Swarm.',
    FILES,
    'the system’s alert box after Publish to Swarm, were it asked for a private file (the menu offers it in Shared only)',
    [['files-row-publish', 'alert']]
  ),
  p(
    'files',
    'files.refused.missing.pin',
    'Your Swarm node did not give that file.',
    FILES,
    'the system’s alert box after Copy to Shared on a Swarm entry the node no longer holds or cannot read',
    [['files-row-to-shared', 'alert']]
  ),
  p(
    'files',
    'files.refused.private-window',
    'Publishing is unavailable in private windows.',
    FILES,
    'the system’s alert box after Publish to Swarm in a private window',
    [['files-row-publish', 'alert']]
  ),
  p(
    'files',
    'files.refused.clipboard',
    'This file could not be put on the clipboard. Use Export instead.',
    FILES,
    'the system’s alert box after Copy, where the system’s clipboard cannot take a file',
    [['files-row-copy', 'alert']]
  ),
  p(
    'files',
    'files.refused.missing',
    'That file is no longer in your files.',
    FILES,
    'the system’s alert box after Publish to Swarm, Copy or Copy to Shared of a file that went meanwhile',
    [
      ['files-row-publish', 'alert'],
      ['files-row-copy', 'alert'],
      ['files-row-to-shared', 'alert'],
    ]
  ),
  p(
    'files',
    'files.refused.failed',
    '{action} failed: {reason}',
    FILES,
    'the system’s alert box when Publish to Swarm, Copy or Copy to Shared fails: the line’s own words, then the reason (“{action} failed.” when there is none)',
    [
      ['files-row-publish', 'alert'],
      ['files-row-copy', 'alert'],
      ['files-row-to-shared', 'alert'],
    ],
    { composed: true }
  ),
  p(
    'files',
    'files.empty',
    'No files yet',
    FILES,
    'the one line of Shared, open, while it holds no file',
    ['files-folder-note']
  ),
  p(
    'files',
    'files.empty.search',
    'No file matches',
    FILES_HTML,
    'in place of the flat list when the filter and the search show nothing',
    ['files-page']
  ),
  p(
    'files',
    'files.held.confirm',
    'Delete {name} of the previous build? This cannot be undone.',
    FILES,
    'that box for a file of a previous build',
    [['files-row-delete', 'ask']]
  ),

  // freedom://publish, with a file sent from freedom://files.
  p(
    'files',
    'publish.staged.publish',
    'Publish',
    PUBLISH_HTML,
    'freedom://publish with a file sent from freedom://files: the button under the file’s name and size',
    ['publish-staged-submit']
  ),
  p('files', 'publish.staged.cancel', 'Cancel', PUBLISH_HTML, 'the button under it', [
    'publish-staged-cancel',
  ]),
  p(
    'files',
    'publish.staged.uploading',
    'Uploading file…',
    PUBLISH,
    'over the bar on freedom://publish once Publish is pressed',
    ['publish-progress-text'],
    // The file writes the three dots as an escape.
    { composed: true, where: [{ as: 'text' }] }
  ),
  p(
    'files',
    'publish.staged.sending',
    'Sending file…',
    PUBLISH,
    'over the bar while the node sends the file to the network',
    ['publish-progress-text'],
    // The file writes the three dots as an escape.
    { composed: true, where: [{ as: 'text' }] }
  ),
  p(
    'files',
    'publish.staged.failed',
    'Upload failed.',
    PUBLISH,
    'the page’s error, when the upload fails with no words of its own',
    ['publish-error-text'],
    { where: [{ as: 'text' }] }
  ),
];

// -- freedom://dapps/log (SPEC §10.9) ---------------------------------------------

const TYPES = [
  ['all', 'All', 'every line'],
  ['session', 'Session', 'the identity unlocked or locked'],
  ['settings', 'Settings', 'a setting or a permission changed, or a dApp’s standing other than its being added or removed'],
  [
    'files',
    'Files',
    'what was done to files from Freedom’s own pages, and what Freedom Agent did with shared files',
  ],
  ['safe', 'Safe', 'what was done to a Safe from the details page'],
  [
    'dapp',
    'dApp',
    'the lines labelled with a dApp’s name: its visits, its being added, re-added or removed, a permission it gave up, a tab of its that Freedom Agent held',
  ],
].map(([id, text, what]) =>
  p(
    'log',
    `log.type.${id}`,
    text,
    DAPPS,
    `a line of the Type menu, and on its button while chosen: ${what}`,
    ['log-filter-type', 'log-filter-type-option']
  )
);
const WHOS = [
  ['all', 'All', 'every line'],
  ['user', 'User', 'what the user did, and what a dApp did while the user used it'],
  ['agent', 'Agent', 'what Freedom Agent did, and what a dApp did on a tab it held'],
  ['browser', 'Browser', 'what Freedom did by itself: a notice raised, the identity locked'],
].map(([id, text, what]) =>
  p(
    'log',
    `log.who.${id}`,
    text,
    DAPPS,
    `a line of the Who menu, and on its button while chosen: ${what}`,
    ['log-filter-who', 'log-filter-who-option']
  )
);

const logPage = [
  p('log', 'log.back', '← All dApps', DAPPS_HTML, 'the link over the page', ['log-back']),
  p('log', 'log.title', 'Activity Log', DAPPS_HTML, 'the heading of freedom://dapps/log', [
    'dapps-log-page',
  ]),
  p('log', 'log.kept', 'Kept 90 days', DAPPS_HTML, 'under the heading', ['dapps-log-page']),
  p('log', 'log.search', 'Search…', DAPPS_HTML, 'the search field, while empty', [
    ['log-search', 'hint'],
  ]),
  p('log', 'log.search.name', 'Search the log', DAPPS_HTML, 'the search field', [
    ['log-search', 'name'],
  ]),
  p('log', 'log.filter.type', 'Type', DAPPS, 'the word on the first filter’s button', [
    'log-filter-type',
  ]),
  p('log', 'log.filter.who', 'Who', DAPPS, 'the word on the second filter’s button', [
    'log-filter-who',
  ]),
  ...TYPES,
  ...WHOS,
  p('log', 'log.export', 'Export', DAPPS_HTML, 'the first button at the right of the toolbar', [
    'log-export',
  ]),
  p('log', 'log.clear', 'Clear all', DAPPS_HTML, 'the second button at the right, in red', [
    'log-clear',
  ]),
  p(
    'log',
    'log.clear.confirm',
    'Clear the whole log? Every session and every dApp’s activity is deleted. This cannot be undone.',
    DAPPS,
    'the system’s confirm box after a click on Clear all',
    [['log-clear', 'ask']]
  ),
  p('log', 'log.box.name', 'Activity log', DAPPS_HTML, 'the accessible name of the box of lines', [
    ['log-sessions', 'name'],
  ]),
  p(
    'log',
    'log.none.filter',
    'Nothing matches',
    DAPPS,
    'in the box, when no line of any session matches the filters and the search',
    ['log-sessions']
  ),
];

// -- the Activity log's lines (SPEC §10.2, §6.12) ----------------------------------

const LOG = ['pane', 'log', 'details'];
const head = (id, text, when, places, more = {}) => p(LOG, id, text, LOGVIEW, when, places, more);
const HEAD = { where: [at('dlog-row-head')] };

/** What a line says was done: the words after the label and its colon. */
const line = (id, text, when, more = {}) =>
  head(`log.line.${id}`, text, `a line of the log: ${when}`, ['.dlog-text'], { ...HEAD, ...more });

const lines = [
  line(
    'dapp-added',
    'Added with {permissions}',
    'a dApp was added (dapp-added); the permissions by their ids, with commas. The line is labelled with the dApp’s name, so its words do not repeat it'
  ),
  line(
    'dapp-added.none',
    'Added with no capability',
    'a dApp was added with no permission. The line is labelled with the dApp’s name, so its words do not repeat it',
    { composed: true }
  ),
  line(
    'dapp-added.auto',
    'Added with {permissions}; Auto-approve on for {list}',
    'a dApp was added with Auto-approve ticked for some permissions. The line is labelled with the dApp’s name, so its words do not repeat it',
    { composed: true }
  ),
  line(
    'dapp-removed.kept',
    'Removed; its shared files were kept',
    'a dApp was removed (dapp-removed) and its shared files kept. The line is labelled with the dApp’s name, so its words do not repeat it',
    { composed: true }
  ),
  line(
    'dapp-removed.removed',
    'Removed; its shared files were removed too',
    'a dApp was removed with its shared files. The line is labelled with the dApp’s name, so its words do not repeat it',
    { composed: true }
  ),
  line(
    'dapp-removed.key-change',
    'Removed after the signing-key warning; its shared files were kept',
    'a dApp was removed while its signing-key warning waited (the Remove dApp sheet that Remove… on Signing key changed raises), its shared files kept. The line is labelled with the dApp’s name, so its words do not repeat it',
    { composed: true }
  ),
  line(
    'dapp-removed.key-change.removed',
    'Removed after the signing-key warning; its shared files were removed too',
    'the same, its shared files removed with it. The line is labelled with the dApp’s name, so its words do not repeat it',
    { composed: true }
  ),
  line(
    'dapp-readded',
    'Re-added after the signing-key warning; the previous build’s data was set aside',
    'a dApp was re-added from Signing key changed (dapp-readded). The line is labelled with the dApp’s name, so its words do not repeat it'
  ),
  line(
    'capability-granted',
    'Granted {permissions} to {dapp}',
    'permissions were granted: a later request’s sheet, or a switch on the details page (capability-granted)'
  ),
  line(
    'capability-revoked',
    'Revoked {permissions} from {dapp}',
    'a permission was switched off on the details page (capability-revoked)'
  ),
  line(
    'capability-relinquished',
    'Gave up {permissions}',
    'the dApp gave a permission up; the line is labelled with the dApp’s name (capability-relinquished)'
  ),
  line(
    'capability-paused',
    'Paused {permission} in {dapp}',
    'one permission was paused (capability-paused)'
  ),
  line(
    'capability-resumed',
    'Resumed {permission} in {dapp}',
    'one permission was resumed (capability-resumed)'
  ),
  line(
    'always-allow.on',
    'Auto-approve turned on for {permission} in {dapp}',
    'Auto-approve was ticked for a permission (always-allow)',
    { composed: true }
  ),
  line(
    'always-allow.off',
    'Auto-approve turned off for {permission} in {dapp}',
    'Auto-approve was cleared for a permission',
    { composed: true }
  ),
  line(
    'sheet-declined',
    'Declined a request from {dapp} for {permissions}',
    'a consent sheet was rejected (sheet-declined)'
  ),
  line('dapp-paused', 'Paused {dapp}', 'the dApp was paused (dapp-paused)', {
    pattern: /^Paused (?!.+ in ).+$/s,
  }),
  line('dapp-resumed', 'Resumed {dapp}', 'the dApp was resumed (dapp-resumed)', {
    pattern: /^Resumed (?!.+ in ).+$/s,
  }),
  line(
    'notice-raised.update',
    'Update waiting for {dapp}, v{from} → v{to}',
    'Freedom found a new build (notice-raised); without the versions when the manifests give none, and “ (signing key rotated)” after them when the build’s key is a rotation',
    {
      composed: true,
      pattern: /^Update waiting for .+?(, v\S+ → v\S+)?( \(signing key rotated\))?$/s,
    }
  ),
  line(
    'notice-raised.missing',
    'Found the manifest of {dapp} missing',
    'Freedom found the latest build has no manifest'
  ),
  line(
    'notice-raised.invalid',
    'Found the manifest of {dapp} invalid',
    'Freedom found the latest build’s manifest does not validate'
  ),
  line(
    'notice-raised.key-change',
    'Found the signing key of {dapp} changed',
    'Freedom found a build signed by another key'
  ),
  line(
    'notice-raised.other',
    'Raised a notice for {dapp}',
    'a notice of a kind this Freedom does not name',
    {
      composed: true,
      pattern: /^Raised a notice for .+$/s,
    }
  ),
  line(
    'update-approved',
    'Approved the {dapp} update, v{from} → v{to}; granted {added}; it no longer has {removed}. From the author: “{note}” ({url})',
    'an update was approved (update-approved): the versions when known; “; granted …” when the build added permissions the user approved; “; it no longer has …” when it dropped some; then the release note the notice showed, in quotation marks, and its address in brackets, each when there was one',
    {
      composed: true,
      pattern:
        /^Approved the .+? update(, v\S+ → v\S+)?(; granted .+?)?(; it no longer has .+?)?(\. From the author: .+)?$/s,
    }
  ),
  line(
    'notice-declined.update',
    'Declined the {dapp} update, v{from} → v{to}',
    'an update was declined (notice-declined)',
    { composed: true, pattern: /^Declined the .+? update(, v\S+ → v\S+)?$/s }
  ),
  line(
    'notice-declined.other',
    'Closed a notice for {dapp} without an answer',
    'another notice was closed with no answer'
  ),
  line(
    'notice-acknowledged.missing',
    'Acknowledged the missing manifest of {dapp}',
    'OK on Update failed, for a build with no manifest (notice-acknowledged)',
    { composed: true }
  ),
  line(
    'notice-acknowledged.invalid',
    'Acknowledged the invalid manifest of {dapp}',
    'OK on Update failed, for a manifest that does not validate',
    { composed: true }
  ),
  line(
    'rotation-accepted',
    'Accepted the signing-key rotation of {dapp}',
    'an update signed by a rotated key was approved (rotation-accepted)'
  ),
  line(
    'allowance-changed',
    'Storage allowance set {from} → {to} for {dapp}',
    'a dApp’s storage allowance was changed (allowance-changed); “, from the storage prompt” after it when the storage prompt did',
    { composed: true, pattern: new RegExp(`^Storage allowance set ${SIZE} → ${SIZE} for .+$`, 's') }
  ),
  line(
    'pool-cap-changed',
    'Total dApp storage set {from} → {to}',
    'Total dApp storage was changed in the pane (pool-cap-changed)',
    { composed: true, pattern: new RegExp(`^Total dApp storage set ${SIZE} → ${SIZE}$`) }
  ),
  line(
    'safe-deleted.value',
    'Value deleted from {owner} safe',
    'a Safe key was deleted on the details page (safe-deleted). The dApp is named in the possessive: “Field Notes’ safe”, “Kiln’s safe” (the apostrophes are straight on screen)',
    { composed: true }
  ),
  line('safe-deleted.all', '{owner} safe emptied', 'Delete all on the Safe tile', {
    composed: true,
    pattern: /^.+ safe( \(DEV\))?( \(removed\))? emptied$/s,
  }),
  line(
    'safe-deleted.previous-build',
    '{owner} previous-build safe deleted',
    'the Safe of a previous build was deleted',
    { composed: true }
  ),
  line(
    'safe-deleted.previous-identity',
    '{owner} previous-identity safe deleted',
    'what a previous identity left of a Safe was deleted',
    { composed: true }
  ),
  line(
    'safe-deleted.other',
    'Data deleted from {owner} safe',
    'a Safe deletion of a kind this Freedom does not name',
    { composed: true }
  ),
  line(
    'safe-copied',
    'Value copied from {owner} safe ({size})',
    'a Safe value was copied on the details page (safe-copied); the size when known',
    {
      composed: true,
      pattern:
        /^Value copied from .+ safe( \(DEV\))?( \(removed\))?( \([\d.]+ (B|KB|MB|GB|TB)\))?$/s,
    }
  ),
  line(
    'data-exported.dapp',
    'Exported the data of {dapp}',
    'Export on the details page’s Settings (data-exported)'
  ),
  line('data-exported.safe', '{owner} safe exported', 'Export on the Safe tile', {
    composed: true,
    pattern: /^.+ safe( \(DEV\))?( \(removed\))? exported$/s,
  }),
  line(
    'data-exported.held-safe',
    '{owner} previous-build safe exported',
    'Export of a previous build’s Safe',
    { composed: true }
  ),
  line('data-exported.files', 'Exported files', 'Export on freedom://files'),
  line('data-exported.log', 'Exported the log', 'Export on freedom://dapps/log'),
  line('data-exported.other', 'Exported data', 'an export of a kind this Freedom does not name'),
  line(
    'files-deleted.previous-identity',
    'Deleted the files left by a previous identity',
    'kept from an earlier log: Delete on the note freedom://files had for the files of a previous identity (files-deleted). The page no longer has the note, so nothing writes the line now'
  ),
  line(
    'files-deleted',
    'Deleted {count} files from {dapp}',
    'files were deleted on freedom://files: “Deleted 1 file”, with “ from {dapp}” when they were one dApp’s; several such lines in a row fold into “Deleted files (×{count})”, with “ from {dapp}” before the count in the same case. A previous build’s file has a line of its own kind (`log.line.files-deleted.previous-build`)',
    {
      composed: true,
      pattern: /^Deleted (\d+ files?|files)(?!.* \(previous build\))( from .+?)?( \(×\d+\))?$/s,
    }
  ),
  line(
    'files-deleted.previous-build',
    'Deleted {count} files from {dapp} (previous build)',
    'a file a previous build of a dApp left was deleted on freedom://files: “Deleted 1 file from {dapp} (previous build)”; several such lines in a row for one dApp fold into “Deleted files from {dapp} (previous build) (×{count})”, and never with the deletes of the dApp’s own files',
    {
      composed: true,
      pattern: /^Deleted (\d+ files?|files)( from .+?)? \(previous build\)( \(×\d+\))?$/s,
    }
  ),
  line(
    'files-added',
    'Added {file}',
    'the user added one file on freedom://files (files-added): its name, cut when it is long (log.file.cut). Each pick is a line of its own: these lines do not fold',
    { composed: true, pattern: /^Added (?!with |files\b|\d+ files?$)(?!.* and \d+ more$).+$/s }
  ),
  line(
    'files-added.more',
    'Added {file} and {count} more',
    'the user added several files in one pick on freedom://files (files-added): the name of the first, cut when it is long, then how many others (“and 1 more”)',
    { composed: true, pattern: /^Added .+ and \d+ more$/s }
  ),
  line(
    'files-added.count',
    'Added {count} files',
    'kept from an earlier log: files added, recorded with no name: how many (“Added 1 file”); such lines in a row read “Added files (×{count})”',
    { composed: true, pattern: /^Added (\d+ files?|files( \(×\d+\))?)$/ }
  ),
  line(
    'file-remarked',
    'Marked {file} from {dapp} {mark}',
    'kept from an earlier log: a file’s mark was changed on freedom://files (file-remarked): the file, its dApp, then `shared` or `private`; several in a row fold into “Re-marked files from {dapp} (×{count})”. The page no longer changes a mark, so nothing writes the line now',
    {
      composed: true,
      pattern: /^(Marked .+ (shared|private)|Re-marked files( from .+?)?( \(×\d+\))?)$/s,
    }
  ),
  line(
    'file-published',
    'Published {file} from {dapp} to {provider}',
    'a file was published from freedom://publish (file-published)',
    { composed: true, pattern: /^Published .+ to (Safe|Files|Swarm|Radicle|\S+)$/s }
  ),
  line(
    'file-copied',
    'Copied {file} from {dapp} ({mark}, {size})',
    'a file was copied to the clipboard on freedom://files (file-copied); its mark and size in brackets, each when known',
    { composed: true, pattern: /^Copied (?!.* to Shared$).+$/s }
  ),
  line(
    'file-copied-to-shared',
    'Copied {file} from {dapp} to Shared',
    'Copy to Shared on freedom://files (file-copied-to-shared): from a dApp’s private file; “Copied {file} from {dapp} (previous build) to Shared” from a previous build’s file',
    { composed: true, pattern: /^Copied .+ from .+ to Shared$/s }
  ),
  line(
    'file-copied-to-shared.swarm',
    'Copied {file} from Swarm to Shared',
    'Copy to Shared on a Swarm entry of freedom://files (file-copied-to-shared)',
    { composed: true, pattern: /^Copied .+ from Swarm to Shared$/s }
  ),
  line(
    'node-entry-deleted',
    'Deleted {name} from the {provider} node',
    'Delete on a Swarm entry or a repository of freedom://files (node-entry-deleted): the entry’s name as the page showed it, then Swarm or Radicle',
    { composed: true, pattern: /^Deleted .+ from the (Swarm|Radicle) node$/s }
  ),
  line(
    'provider-control.unseed',
    'Unseeded {repository} ({provider}) for {dapp}',
    'unseed on the Radicle tile of a details page (provider-control). Delete of a repository on freedom://files writes node-entry-deleted',
    { composed: true }
  ),
  line(
    'provider-control.delete',
    'Deleted {item} ({provider}) for {dapp}',
    'a provider’s own delete, done for the user from Freedom’s pages',
    { composed: true, pattern: /^Deleted .+ \((Safe|Files|Swarm|Radicle|\S+)\) for .+$/s }
  ),
  line(
    'provider-control.other',
    'Used {action} on {item} ({provider}) for {dapp}',
    'another control of a provider',
    { composed: true }
  ),
  line(
    'wallet-disconnected',
    'Disconnected the wallet from {dapp}',
    'Disconnect on the Wallet tile (wallet-disconnected)'
  ),
  line(
    'developer-setting.on',
    'Development realm turned on',
    'the pane’s developer setting was switched on (developer-setting)',
    { composed: true }
  ),
  line('developer-setting.off', 'Development realm turned off', 'it was switched off', {
    composed: true,
  }),
  line('dev-wiped', 'Wiped development data', 'Wipe development data in the pane (dev-wiped)'),
  line(
    'agent-control.on',
    'Freedom Agent control turned on for {dapp}',
    'the dApp’s Agent control was switched on (agent-control)',
    { composed: true }
  ),
  line('agent-control.off', 'Freedom Agent control turned off for {dapp}', 'it was switched off', {
    composed: true,
  }),
  line(
    'agent-auto-approve',
    'Auto-approve adding files under Freedom Agent turned on for {dapp}',
    'one of the two boxes under Agent control was ticked or cleared (agent-auto-approve): “adding” or “copying”, “on” or “off”',
    {
      composed: true,
      pattern: /^Auto-approve (adding|copying) files under Freedom Agent turned (on|off) for .+$/s,
    }
  ),
  line(
    'activity-cleared',
    'Cleared the activity list of {dapp}',
    'a dApp’s activity was cleared (activity-cleared)'
  ),
  line(
    'log-cleared',
    'Cleared the log',
    'Clear all on freedom://dapps/log; the first line of the log it leaves (log-cleared)'
  ),
  line(
    'event',
    '{event}',
    'an entry of a kind this Freedom has no words for: the entry’s own name',
    { composed: true, pattern: /^[a-z]+(-[a-z]+)+$/ }
  ),
  line(
    'agent.switch',
    '"Agent can read shared files" turned on',
    'one of the pane’s two Agent switches was changed: “read” or “add”, “on” or “off”',
    { composed: true, pattern: /^"Agent can (read|add) shared files" turned (on|off)$/ }
  ),
  line(
    'agent.conversation',
    'Read {count} shared files, added {count} shared files, listed shared files (×{count}), {count} other actions',
    'what Freedom Agent did with shared files in one conversation, by its entries: each part only when it happened, “1 shared file” and “1 other action” for one, the first letter a capital; the line opens to the entries',
    {
      composed: true,
      pattern:
        /^(read \d+ shared files?|added \d+ shared files?|listed shared files( \(×\d+\))?|\d+ other actions?)(, (read \d+ shared files?|added \d+ shared files?|listed shared files( \(×\d+\))?|\d+ other actions?))*$/i,
    }
  ),
  line(
    'agent.conversation.none',
    'No file actions',
    'a conversation of Freedom Agent with no entry',
    { composed: true }
  ),
  line(
    'agent.custody',
    'Held the tab, {count} prompts answered',
    'Freedom Agent held a tab of the dApp: how many prompts were answered there (“1 prompt” for one); the line is labelled with the dApp’s name and opens to them',
    { composed: true, pattern: /^Held the tab, \d+ prompts? answered$/ }
  ),
  line('session.unlocked', 'Identity unlocked', 'the identity was unlocked'),
  line('session.locked', 'Identity locked', 'the identity was locked by the user'),
  line(
    'session.locked.idle',
    'Identity locked ({limit} idle)',
    'the identity was locked by the idle timer: the limit in minutes (“15 min”), or hours when whole (“2 h”); “(idle)” alone when the entry holds none',
    { composed: true, pattern: /^Identity locked \((\d+ (min|h) )?idle\)$/ }
  ),
  line(
    'visit',
    '{count} calls,',
    'a visit of a dApp, labelled with its name: how many calls it made (“1 call,”); visits folded into one line start “{count} more visits, ”. The line opens to its calls',
    { composed: true, pattern: /^(\d+ more visits?, )?\d+ calls?,$/ }
  ),
];

const logRows = [
  head(
    'log.session.rule',
    '──',
    'the line that starts the latest session: a rule before its words',
    ['.dlog-new-rule'],
    { composed: false, where: [at('dlog-new-session')] }
  ),
  head('log.session.new', 'new session', 'after that rule', ['.dlog-new-word'], {
    where: [at('dlog-new-session')],
  }),
  head(
    'log.session.start',
    '{day} {month} {year} {time}',
    'after “new session”: when the session started (“2 Nov 2026 09:30”)',
    ['.dlog-new-time'],
    {
      composed: true,
      pattern: new RegExp(`^\\d{1,2} [A-Z][a-z]{2} \\d{4} ${CLOCK}$`),
      where: [at('dlog-new-session')],
    }
  ),
  head(
    'log.session.past',
    'session',
    'the line of an earlier session, a button that opens it in place',
    ['.dlog-past-word'],
    {
      where: [at('dlog-past-session')],
    }
  ),
  head(
    'log.session.span',
    '{day} {month} {year} {time} – {time}',
    'after “session”: when it started and ended (“2 Nov 2026 09:30 – 10:00”), with the end’s date too when it is another day’s',
    ['.dlog-past-time'],
    {
      composed: true,
      pattern: new RegExp(
        `^\\d{1,2} [A-Z][a-z]{2} \\d{4} ${CLOCK}( – (\\d{1,2} [A-Z][a-z]{2} \\d{4} )?${CLOCK})?$`
      ),
      where: [at('dlog-past-session')],
    }
  ),
  head(
    'log.session.span.tooltip',
    '{start} to {end}',
    `the tooltip of an earlier session’s line: its start and its end, each ${LOCALE}`,
    [['.dlog-past', 'tip']],
    {
      composed: true,
      pattern: new RegExp(`^${DT}( to ${DT})?$`),
      where: [at('dlog-past-session', 'tooltip')],
    }
  ),
  head(
    'log.time.tooltip',
    '{time}',
    `the tooltip of a time: of a line’s, of “new session”’s date, of a line of what Freedom Agent did: ${LOCALE}`,
    [
      ['.dlog-time', 'tip'],
      ['.dlog-new-time', 'tip'],
      ['.dlog-entry', 'tip'],
    ],
    { composed: true, pattern: new RegExp(`^${DT}$`), where: [at('dlog-row-head', 'tooltip')] }
  ),
  head(
    'log.session.none',
    'nothing has happened yet',
    'under “new session”, while the session has no line',
    ['.dlog-none'],
    {
      where: [at('dlog-session')],
    }
  ),
  head(
    'log.session.none.filter',
    'nothing matches',
    'under a session’s line, when a filter leaves it none',
    ['.dlog-none'],
    {
      where: [at('dlog-session')],
    }
  ),
  head(
    'log.row.time',
    '{hours}:{minutes}',
    'the first column of a line: when, by the 24-hour clock',
    ['.dlog-time'],
    { composed: true, pattern: new RegExp(`^${CLOCK}$`), ...HEAD }
  ),
  head(
    'log.row.time.other-day',
    '{day} {month}, {hours}:{minutes}',
    'the first column of a line of another day than its session’s start: the day and the month’s first three letters before the time (“3 Nov, 00:33”)',
    ['.dlog-time'],
    { composed: true, pattern: new RegExp(`^\\d{1,2} [A-Z][a-z]{2}, ${CLOCK}$`), ...HEAD }
  ),
  head(
    'log.row.user',
    'User',
    'the second column of a line the user’s action made, and of a dApp’s line while the user used it',
    ['.dlog-actor'],
    HEAD
  ),
  head(
    'log.row.agent',
    'Agent',
    'the second column of what Freedom Agent did, and of a dApp’s line on a tab it held',
    ['.dlog-actor'],
    HEAD
  ),
  head(
    'log.row.browser',
    'Browser',
    'the second column of what Freedom did by itself: a notice raised, the identity locked by the idle timer',
    ['.dlog-actor'],
    HEAD
  ),
  head(
    'log.row.closed',
    '▸',
    'before the label of a line that opens (a visit, a conversation of Freedom Agent, a tab it held), while closed',
    ['.dlog-marker'],
    {
      composed: true,
      ...HEAD,
    }
  ),
  head('log.row.open', '▾', 'that mark while the line is open', ['.dlog-marker'], {
    composed: true,
    ...HEAD,
  }),
  head(
    'log.label.session',
    'Session',
    'the label of a line about the identity',
    ['.dlog-label'],
    HEAD
  ),
  head(
    'log.label.settings',
    'Settings',
    'the label of a line about a setting, a permission or a dApp’s standing other than its being added or removed',
    ['.dlog-label'],
    HEAD
  ),
  head(
    'log.label.files',
    'Files',
    'the label of a line about files: what was done on Freedom’s own pages, and what Freedom Agent did with shared files',
    ['.dlog-label'],
    HEAD
  ),
  head(
    'log.label.safe',
    'Safe',
    'the label of a line about a Safe: a value copied or deleted, a Safe emptied or exported',
    ['.dlog-label'],
    HEAD
  ),
  head('log.row.colon', ':', 'after the label', ['.dlog-what'], { composed: true, ...HEAD }),
  head(
    'log.mark.dev',
    '(DEV)',
    'after the name of a `dev:` dApp, wherever a line names it',
    ['.dlog-dev'],
    HEAD
  ),
  head(
    'log.mark.removed',
    '(removed)',
    'after the name of a dApp that is no longer added, muted (not on the line that says it was removed)',
    ['dlog-row-head.dlog-dim'],
    HEAD
  ),
  head(
    'log.mark.removed.tooltip',
    '{key} (removed)',
    'the tooltip of the name of a dApp that is no longer added (the key alone otherwise)',
    [['.dlog-name', 'tip']],
    { composed: true, pattern: /^\S+ \(removed\)$/, where: [at('dlog-row-head', 'tooltip')] }
  ),
  head(
    'log.file.cut',
    '{start}…',
    'a file’s name in a line of the log, when it is longer than 32 characters: its first 31 and “…”, the whole name in the tooltip',
    ['.dlog-file'],
    { ...HEAD, composed: true, pattern: /^.{31}…$/su }
  ),
  head(
    'log.visit.when',
    '{start} to {end}',
    'after a visit’s calls, muted: its start, then “ to now” while it is open, “ to {time}” once it ended, nothing when it ended in the minute it started. On the details page the day comes first: “today, ”, “yesterday, ” or “2 Nov, ”',
    ['dlog-row-head.dlog-dim'],
    {
      composed: true,
      pattern: new RegExp(
        `^((today|yesterday|\\d{1,2} [A-Z][a-z]{2}), )?${CLOCK}( to (now|${CLOCK}))?$`
      ),
      ...HEAD,
    }
  ),

  // An open line: its entries.
  head('log.entry.none', 'no actions', 'under an open line that has no entry', ['.dlog-none'], {
    where: [at('dlog-row')],
  }),
  head(
    'log.entry.tooltip',
    '{provider} · {time}',
    `the tooltip of a call’s line: its provider’s id and when it was made, ${LOCALE}; “ to {time}” after it when calls were folded into the line`,
    [['.dlog-entry', 'tip']],
    {
      composed: true,
      pattern: new RegExp(`^[a-z]+ · ${DT}( to ${CLOCK})?$`),
      where: [at('dlog-entry', 'tooltip')],
    }
  ),
  head(
    'log.entry.method',
    '{method}',
    'the first word of a call’s line: the method’s name as the dApp called it (`files_write`)',
    ['.dlog-entry-action'],
    { composed: true, pattern: /^[a-z]+_[A-Za-z]+$/, where: [at('dlog-entry')] }
  ),
  ...[
    ['read', 'Freedom Agent read a shared file'],
    ['added', 'Freedom Agent added a shared file'],
    ['listed', 'Freedom Agent listed shared files'],
    ['safe', 'the answer about Safe reads on a tab Freedom Agent held'],
  ].map(([word, what]) =>
    head(
      `log.entry.agent.${word}`,
      word,
      `the first word of an entry of Freedom Agent’s: ${what}`,
      ['.dlog-entry-action'],
      {
        composed: true,
        where: [at('dlog-entry')],
      }
    )
  ),
  head(
    'log.entry.count',
    '×{count}',
    'after the first word, when the same call was made more than once in a row',
    ['.dlog-count'],
    {
      composed: true,
      pattern: /^×\d+$/,
      where: [at('dlog-entry')],
    }
  ),
  ...[
    ['mark.shared', 'shared', 'a file call: the file’s mark'],
    ['mark.private', 'private', 'a file call: the file’s mark'],
    ['overwritten', 'overwritten', 'a write that replaced a file'],
    ['created', 'created', 'a write that made a new file'],
    ['was', 'was {name}', 'a rename (`files_rename`): the name before'],
    ['from', 'from {author}/{name}', 'a copy of another dApp’s shared file: its source'],
    [
      'publication',
      '{provider} {reference}',
      'a publication recorded: the provider’s id and the reference',
      { pattern: /^(swarm|radicle|ipfs) \S+$/ },
    ],
    ['any-type', 'any type', 'a listing or a watch with no type named'],
    [
      'files',
      '{count} files',
      'a listing: how many files it returned (“1 file”)',
      { pattern: /^\d+ files?$/ },
    ],
    [
      'authors',
      '{count} authors',
      'a listing: of how many authors (“1 author”)',
      { pattern: /^\d+ authors?$/ },
    ],
    ['no-type', 'no type named', 'a pick or a listing with an empty list of types'],
    ['issue', 'issue {id}', 'a Radicle call on an issue'],
    ['now', 'now {state}', 'a Radicle call that changed an issue’s state'],
    ['value', 'value {value}', 'a wallet call that sends value'],
    ['auto', 'auto-approved', 'how the call was answered: under Auto-approve'],
    ['prompt', 'you approved', 'how the call was answered: the user approved its prompt'],
    [
      'custody',
      'you approved (Agent tab)',
      'how the call was answered: the user approved its prompt on a tab Freedom Agent held',
    ],
    ['wallet', 'wallet approval', 'how the call was answered: by the wallet’s own approval'],
    [
      'returned',
      '{count} files returned',
      'a listing by Freedom Agent: how many files it got (“1 file returned”)',
      { pattern: /^\d+ files? returned$/ },
    ],
    ['more', 'more files', 'an entry of Freedom Agent’s that names no file'],
  ].map(([id, text, what, more = {}]) =>
    head(
      `log.entry.fact.${id}`,
      text,
      `a fact of an entry’s line, muted, the facts set apart by “ · ”: ${what}`,
      ['dlog-entry.dlog-dim'],
      { composed: true, where: [at('dlog-entry')], ...more }
    )
  ),
  ...[
    ['refused', 'refused', 'the user refused the call’s prompt'],
    ['refused.custody', 'refused (Agent tab)', 'the user refused it on a tab Freedom Agent held'],
    [
      'limited',
      'stopped by a limit: {reason}',
      'a limit stopped the call: the reason and the code, with a comma, each when known (“stopped by a limit” alone otherwise)',
      { pattern: /^stopped by a limit(: .+)?$/ },
    ],
    [
      'failed',
      'failed: {reason}',
      'the call failed: the reason and the code (“failed” alone otherwise)',
      { pattern: /^failed(: .+)?$/ },
    ],
  ].map(([id, text, what, more = {}]) =>
    head(
      `log.entry.outcome.${id}`,
      text,
      `the end of an entry’s line, in red: ${what}`,
      ['.dlog-bad'],
      {
        composed: true,
        where: [at('dlog-entry')],
        ...more,
      }
    )
  ),
  ...[
    ['allowed', 'you allowed safe reads on this tab', 'the user allowed them'],
    ['refused', 'you refused safe reads on this tab', 'the user refused them'],
    [
      'setting',
      'safe reads refused on this tab: Freedom Agent control is off for this dApp',
      'Agent control is off for the dApp',
    ],
  ].map(([id, text, what]) =>
    head(
      `log.entry.safe-read.${id}`,
      text,
      `after “safe” on an entry of a tab Freedom Agent held: ${what}`,
      ['.dlog-entry'],
      {
        where: [at('dlog-entry')],
      }
    )
  ),
];

// -- elsewhere (SPEC §10.6, §9.3) -------------------------------------------------

const other = [
  p(
    'other',
    'other.swarm.managed',
    'Managed in dApps',
    HTML,
    'the Wallet tab’s Swarm Permissions screen for an added dApp: the heading of the section that stands in place of the switches, the identity and Disconnect',
    ['swarm-perms-dapp-section']
  ),
  p(
    'other',
    'other.swarm.managed.text',
    '{name} is an added dApp. Its Swarm access, along with everything else it was granted, is managed on its details page.',
    HTML,
    'under that heading',
    ['swarm-perms-dapp-section'],
    { composed: true }
  ),
  p('other', 'other.swarm.managed.open', 'Open dApp details', HTML, 'the link under it', [
    'swarm-perms-dapp-open',
  ]),
  p(
    'other',
    'other.agent.add',
    'Add “{name}” to the dApp shared folder?',
    AGENT,
    'the question on Freedom Agent’s approval card, when the Agent asks to add a file to the shared folder',
    ['agent-approval-action']
  ),
  p(
    'other',
    'other.agent.replace',
    'Replace “{name}” in the dApp shared folder?',
    AGENT,
    'that question when a file of that name by the Agent is already there',
    ['agent-approval-action']
  ),
  p(
    'other',
    'other.agent.facts',
    '{type} · {size}. Added as author “agent” to the shared folder in freedom://files; every dApp you granted shared read can see it.',
    AGENT,
    'under the question: the file’s type and size, then what approving does',
    ['agent-approval-origin'],
    { composed: true }
  ),
  p(
    'other',
    'other.agent.facts.replace',
    '{type} · {size}. Added as author “agent” to the shared folder in freedom://files; every dApp you granted shared read can see it. This replaces a file Agent added earlier.',
    AGENT,
    'that line when the file replaces one',
    ['agent-approval-origin'],
    { composed: true }
  ),
  p(
    'other',
    'other.agent.add.button',
    'Add file',
    AGENT,
    'the button that approves, when the Agent adds a file',
    ['agent-approval-approve']
  ),
  p(
    'other',
    'other.agent.replace.button',
    'Replace file',
    AGENT,
    'that button when the file replaces one',
    ['agent-approval-approve']
  ),
];

// -- what the pages fill in from the gallery's own world ---------------------------

const FIXTURE = [
  // a build's reference, a signing key, an account, a postage reference
  /^(ipfs|bzz):[a-z0-9]+$/,
  /^z[1-9A-HJ-NP-Za-km-z]{40,}$/,
  /^0x[0-9a-f]{4}…[0-9a-f]{4}$/i,
  /^bzz:\/\/[0-9a-f]{64}\/?$/,
  // an author's addresses without their scheme
  /^[a-z]+\.example(\/\S*)?$/,
  // addresses Freedom does not open (SPEC §4.2), written as text, and their author
  'freedom://settings',
  'freedom://dapps/log',
  'ftp://kiln.example/src',
  'Kiln Works',
  // file names of every kind the gallery writes, alone or after their author
  /^([a-z0-9.:-]+\/)?[a-z0-9-]+\.(md|txt|png|json|html|pdf|csv|svg)$/,
  /^(text|image|application)\/[a-z*]+$/,
  // a folder of files on the Swarm node, and repositories, by their names
  'seed-swap',
  'dotfiles',
  'seed-catalogue',
  'field-notes',
  // a file's content address
  /^baf[a-z0-9]{40,}$/,
];

// The gallery's own, by the class of the element: a Safe key's name.
const FIXTURE_CLASSES = ['dp-tname'];
// By the place: a description on the details page, a staged file's name.
const FIXTURE_PLACES = ['dapp-description'];

// Facts set side by side, each a string of its own: an entry's muted facts
// (“march.md · shared · created · 2.0 KB”), the lines of a file's tooltip.
const JOINED = [
  { in: 'dlog-entry.dlog-dim', by: ' · ', kind: 'text' },
  { in: 'files-row.mono', by: '\n', kind: 'attribute' },
  { in: 'files-held-row.mono', by: '\n', kind: 'attribute' },
];

// Two more reasons the unlock prompt gives, asked for from a page.
const SEALED =
  'asked only before the first unlock of a session, when freedom://files shows its locked screen in place of the control: no control reaches it';
const UNLOCK_REASONS = [
  ['open-safe', 'Open a safe', DAPPS, 'Unlock is pressed on the Safe tile of a details page'],
  ['dapps-page', 'dApps', DAPPS, 'Unlock is pressed on the locked screen of freedom://dapps'],
  [
    'export-dapp',
    'Export dApp data',
    CORE,
    'Export is pressed in the Settings of a details page (or on the Remove dApp sheet) for a dApp whose Safe holds anything',
  ],
  ['export-files', 'Export files', CORE, `files are exported on freedom://files (${SEALED})`],
  [
    'publish-file',
    'Publish a file',
    CORE,
    `Publish to Swarm is chosen on freedom://files (${SEALED})`,
  ],
  ['copy-file', 'Copy a file', CORE, `Copy is chosen on freedom://files (${SEALED})`],
];

// The titles Freedom gives the system's own boxes for choosing a folder or files.
const pickers = [
  [
    'dapp',
    'Export dApp data to a folder',
    'details',
    'dapp-export',
    'Export in the Settings of a details page',
  ],
  [
    'safe',
    'Export a safe to a folder',
    'details',
    'safe-export',
    'Export on the Safe tile, and Export of a previous build’s Safe',
  ],
  ['log', 'Export the activity log', 'log', 'log-export', 'Export on freedom://dapps/log'],
  [
    'files',
    'Export files to a folder',
    'files',
    'files-export-choice',
    'a line of Export’s menu on freedom://files, and Export of a previous build’s file',
  ],
  ['add', 'Add files to your shared folder', 'files', 'files-add', 'Add on freedom://files'],
].map(([id, text, surface, test, what]) =>
  p(surface, `picker.${id}`, text, CORE, `the title of the system’s own box after ${what}`, [
    [test, 'picker title'],
  ])
);

module.exports = {
  STRINGS: [
    ...launcher,
    ...details,
    ...files,
    ...logPage,
    ...lines,
    ...logRows,
    ...other,
    ...pickers,
  ],
  FIXTURE,
  FIXTURE_CLASSES,
  FIXTURE_PLACES,
  JOINED,
  UNLOCK_REASONS,
};
