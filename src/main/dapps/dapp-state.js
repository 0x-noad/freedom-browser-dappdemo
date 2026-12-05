/**
 * The state of a tab, or of a dapp away from its tab (SPEC.md §10.1): six
 * colours with fixed values and one table of thirteen states. A tab is in
 * exactly one state, the first row of the table that is true of it. The
 * address-bar indicator and the pane's banner take the row's colour; the
 * banner shows its label (exact), its helper line and its one action.
 *
 * Pure: core.js gathers the facts, this module only reads them.
 */

const { requiresFreedomLine } = require('./host-releases');

/** §10.1: the six state colours. The values are fixed by the specification. */
const STATE_COLOURS = Object.freeze({
  purple: '#8b5cf6',
  blue: '#3b82f6',
  yellow: '#eab308',
  orange: '#f97316',
  red: '#ef4444',
  grey: '#9ca3af',
});

/** The one action a row names, with the words a screen reader hears for it. */
const ACTION_LABELS = Object.freeze({
  review: 'Review',
  show: 'Show',
  add: 'Add',
});

/**
 * §10.1's table, in its order. `when` reads the facts:
 *   dapp              the site is a dapp (a valid manifest, or a record)
 *   added             it has a record and holds a grant
 *   identityExists    an identity vault exists
 *   sealed            the vault has not been unlocked once this session
 *   pending           the unanswered notice: update, missing, invalid, key-change
 *   needsNewerHost    the manifest's minSpecVersion is above the host's
 *   minSpecVersion    that figure
 *   connected         added, not paused, no notice, unsealed, and open in the tab
 *                     (or, away from a tab, in any open tab)
 *   unavailableProvider  the display name of a provider it holds a grant under
 *                     that is unavailable, or null
 *   promptWaiting     a prompt of this tab (or any of its tabs) waits for an answer
 *   agentHolds        Freedom Agent holds the tab (or any of its tabs)
 *   paused            the dapp is paused
 */
const STATES = Object.freeze([
  {
    id: 'identity-needed',
    colour: 'orange',
    // The pane shows its create identity screen in place of the banner (§10.7).
    label: 'Identity needed',
    helper: () => null,
    action: null,
    when: (f) => Boolean(f.dapp) && !f.identityExists,
  },
  {
    id: 'locked',
    colour: 'orange',
    // The pane shows its unlock screen in place of the banner (§10.7).
    label: 'Locked',
    helper: () => null,
    action: null,
    when: (f) => Boolean(f.added) && Boolean(f.sealed),
  },
  {
    id: 'key-change',
    colour: 'red',
    label: 'Signing key changed',
    helper: () => 'Review the change to its signing key.',
    action: 'review',
    when: (f) => f.pending === 'key-change',
  },
  {
    id: 'error-reading',
    colour: 'red',
    label: 'Error reading this dApp',
    helper: () => 'Review the update that failed.',
    action: 'review',
    when: (f) => Boolean(f.added) && (f.pending === 'missing' || f.pending === 'invalid'),
  },
  {
    id: 'update-freedom',
    colour: 'red',
    label: 'Update Freedom',
    // The release that has the specification the manifest asks for, when
    // the host can name it; else that specification's number (host-releases.js).
    helper: (f) => requiresFreedomLine(f.minSpecVersion),
    action: null,
    when: (f) => Boolean(f.dapp) && Boolean(f.needsNewerHost),
  },
  {
    id: 'provider-unavailable',
    colour: 'red',
    label: 'Provider unavailable',
    helper: (f) => `${f.unavailableProvider} isn’t running.`,
    action: null,
    when: (f) => Boolean(f.connected) && Boolean(f.unavailableProvider),
  },
  {
    id: 'action-required',
    colour: 'orange',
    label: 'Action required',
    helper: () => 'Answer this dApp’s request.',
    action: 'show',
    when: (f) => Boolean(f.promptWaiting),
  },
  {
    id: 'update-waiting',
    colour: 'orange',
    label: 'Update waiting',
    helper: () => 'Review changes to the dApp.',
    action: 'review',
    when: (f) => f.pending === 'update',
  },
  {
    id: 'agent',
    colour: 'blue',
    label: 'Agent in control',
    helper: () => null,
    action: null,
    when: (f) => Boolean(f.connected) && Boolean(f.agentHolds),
  },
  {
    id: 'paused',
    colour: 'yellow',
    label: 'Paused',
    helper: () => 'Click the play button to resume.',
    action: null,
    when: (f) => Boolean(f.added) && Boolean(f.paused),
  },
  {
    id: 'not-connected',
    colour: 'yellow',
    label: 'Not connected',
    helper: () => 'Add this dApp to connect it.',
    action: 'add',
    when: (f) => Boolean(f.dapp) && !f.added,
  },
  {
    id: 'connected',
    colour: 'purple',
    label: 'Connected',
    helper: () => null,
    action: null,
    when: (f) => Boolean(f.connected),
  },
  {
    id: 'not-a-dapp',
    colour: 'grey',
    label: 'Not a dApp',
    helper: () => null,
    action: null,
    when: () => true,
  },
]);

function view(row, facts) {
  return {
    id: row.id,
    colour: row.colour,
    label: row.label,
    helper: row.helper(facts),
    action: row.action,
    actionLabel: row.action ? ACTION_LABELS[row.action] : null,
  };
}

/** The state of a tab: the first row of §10.1's table that is true of `facts`. */
function resolveState(facts = {}) {
  return view(
    STATES.find((row) => row.when(facts)),
    facts
  );
}

/**
 * The state of an added dapp away from its tab (a row of the pane's list, a
 * launcher tile): the first true row over the dapp and all its open tabs, or
 * null when no row but the last is true of it, which is an added dapp open
 * in no tab with nothing else to say. It then carries no mark (§10.1).
 */
function resolveMark(facts = {}) {
  const state = resolveState({ ...facts, dapp: true, added: true });
  return state.id === 'not-a-dapp' ? null : state;
}

module.exports = { STATE_COLOURS, STATES, ACTION_LABELS, resolveState, resolveMark };
