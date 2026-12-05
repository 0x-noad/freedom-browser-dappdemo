const { STATE_COLOURS, STATES, resolveState, resolveMark } = require('./dapp-state');

// A dapp that is added, connected in its tab, with nothing else true of it.
const CONNECTED = {
  dapp: true,
  added: true,
  identityExists: true,
  sealed: false,
  pending: null,
  needsNewerHost: false,
  minSpecVersion: null,
  connected: true,
  unavailableProvider: null,
  promptWaiting: false,
  agentHolds: false,
  paused: false,
};

describe('the state colours and the state table (SPEC.md §10.1)', () => {
  test('six colours with the fixed values', () => {
    expect(STATE_COLOURS).toEqual({
      purple: '#8b5cf6',
      blue: '#3b82f6',
      yellow: '#eab308',
      orange: '#f97316',
      red: '#ef4444',
      grey: '#9ca3af',
    });
  });

  test('thirteen states, in the order of the table, each with its colour and exact label', () => {
    expect(STATES.map((s) => [s.colour, s.id, s.label, s.action])).toEqual([
      ['orange', 'identity-needed', 'Identity needed', null],
      ['orange', 'locked', 'Locked', null],
      ['red', 'key-change', 'Signing key changed', 'review'],
      ['red', 'error-reading', 'Error reading this dApp', 'review'],
      ['red', 'update-freedom', 'Update Freedom', null],
      ['red', 'provider-unavailable', 'Provider unavailable', null],
      ['orange', 'action-required', 'Action required', 'show'],
      ['orange', 'update-waiting', 'Update waiting', 'review'],
      ['blue', 'agent', 'Agent in control', null],
      ['yellow', 'paused', 'Paused', null],
      ['yellow', 'not-connected', 'Not connected', 'add'],
      ['purple', 'connected', 'Connected', null],
      ['grey', 'not-a-dapp', 'Not a dApp', null],
    ]);
  });

  test('each state on its own: label, colour, helper line and action', () => {
    const cases = [
      [
        { dapp: true, identityExists: false },
        // The pane shows its create identity screen in place of the banner: no helper, no action.
        'Identity needed',
        'orange',
        null,
        null,
      ],
      [
        { ...CONNECTED, connected: false, sealed: true },
        // The pane shows its unlock screen in place of the banner.
        'Locked',
        'orange',
        null,
        null,
      ],
      [
        { ...CONNECTED, connected: false, pending: 'key-change' },
        'Signing key changed',
        'red',
        'Review the change to its signing key.',
        'Review',
      ],
      [
        { ...CONNECTED, connected: false, pending: 'missing' },
        'Error reading this dApp',
        'red',
        'Review the update that failed.',
        'Review',
      ],
      [
        { ...CONNECTED, connected: false, pending: 'invalid' },
        'Error reading this dApp',
        'red',
        'Review the update that failed.',
        'Review',
      ],
      [
        { ...CONNECTED, needsNewerHost: true, minSpecVersion: '2' },
        'Update Freedom',
        'red',
        'Requires Freedom BrowserSpec v2.',
        null,
      ],
      [
        { ...CONNECTED, unavailableProvider: 'Swarm' },
        'Provider unavailable',
        'red',
        'Swarm isn’t running.',
        null,
      ],
      [
        { ...CONNECTED, promptWaiting: true },
        'Action required',
        'orange',
        'Answer this dApp’s request.',
        'Show',
      ],
      [
        { ...CONNECTED, connected: false, pending: 'update' },
        'Update waiting',
        'orange',
        'Review changes to the dApp.',
        'Review',
      ],
      [{ ...CONNECTED, agentHolds: true }, 'Agent in control', 'blue', null, null],
      [
        { ...CONNECTED, connected: false, paused: true },
        'Paused',
        'yellow',
        'Click the play button to resume.',
        null,
      ],
      [
        { dapp: true, added: false, identityExists: true },
        'Not connected',
        'yellow',
        'Add this dApp to connect it.',
        'Add',
      ],
      [CONNECTED, 'Connected', 'purple', null, null],
      [{}, 'Not a dApp', 'grey', null, null],
    ];
    for (const [facts, label, colour, helper, actionLabel] of cases)
      expect(resolveState(facts)).toMatchObject({ label, colour, helper, actionLabel });
  });

  test('a tab is in exactly one state: the first true row wins', () => {
    // Everything true at once: the first row.
    const all = {
      ...CONNECTED,
      identityExists: false,
      sealed: true,
      pending: 'key-change',
      needsNewerHost: true,
      unavailableProvider: 'Swarm',
      promptWaiting: true,
      agentHolds: true,
      paused: true,
    };
    expect(resolveState(all).id).toBe('identity-needed');
    // Taking the rows away from the top, each next one shows.
    const steps = [
      [{ identityExists: true }, 'locked'],
      [{ sealed: false }, 'key-change'],
      [{ pending: 'missing' }, 'error-reading'],
      [{ pending: 'update' }, 'update-freedom'],
      [{ needsNewerHost: false }, 'provider-unavailable'],
      [{ unavailableProvider: null }, 'action-required'],
      [{ promptWaiting: false }, 'update-waiting'],
      [{ pending: null }, 'agent'],
      [{ agentHolds: false }, 'paused'],
      [{ paused: false }, 'connected'],
      [{ connected: false, added: false }, 'not-connected'],
      [{ dapp: false }, 'not-a-dapp'],
    ];
    let facts = all;
    for (const [patch, id] of steps) {
      facts = { ...facts, ...patch };
      expect(resolveState(facts).id).toBe(id);
    }
  });

  test('order pairs the table settles: a warning over a prompt, a prompt over an update, the Agent over a pause', () => {
    expect(resolveState({ ...CONNECTED, pending: 'key-change', promptWaiting: true }).id).toBe(
      'key-change'
    );
    expect(resolveState({ ...CONNECTED, pending: 'update', promptWaiting: true }).id).toBe(
      'action-required'
    );
    expect(
      resolveState({ ...CONNECTED, connected: false, pending: 'update', paused: true }).id
    ).toBe('update-waiting');
    // A site that is not added and asks: the sheet is a prompt, so it is orange.
    expect(
      resolveState({ dapp: true, added: false, identityExists: true, promptWaiting: true }).id
    ).toBe('action-required');
    // Without an identity every dapp is orange, added or not; any other site is grey.
    expect(resolveState({ dapp: true, added: false, identityExists: false }).id).toBe(
      'identity-needed'
    );
    expect(resolveState({ dapp: false, identityExists: false }).id).toBe('not-a-dapp');
    // Locked is an added dapp's state; a site without a record is yellow before the unlock.
    expect(resolveState({ dapp: true, added: false, identityExists: true, sealed: true }).id).toBe(
      'not-connected'
    );
    // Provider unavailable and Agent in control are states of a connected dapp only.
    expect(
      resolveState({
        ...CONNECTED,
        connected: false,
        paused: true,
        unavailableProvider: 'Swarm',
        agentHolds: true,
      }).id
    ).toBe('paused');
  });

  test('away from its tab: the first true row over the dapp, and no mark for an idle added dapp', () => {
    const idle = { ...CONNECTED, connected: false };
    expect(resolveMark(idle)).toBeNull();
    expect(resolveMark({ ...idle, connected: true })).toMatchObject({
      colour: 'purple',
      label: 'Connected',
    });
    expect(resolveMark({ ...idle, paused: true })).toMatchObject({
      colour: 'yellow',
      label: 'Paused',
    });
    expect(resolveMark({ ...idle, pending: 'update' })).toMatchObject({
      colour: 'orange',
      label: 'Update waiting',
    });
    expect(resolveMark({ ...idle, pending: 'invalid' })).toMatchObject({
      colour: 'red',
      label: 'Error reading this dApp',
    });
    expect(resolveMark({ ...idle, connected: true, agentHolds: true })).toMatchObject({
      colour: 'blue',
      label: 'Agent in control',
    });
    expect(resolveMark({ ...idle, promptWaiting: true })).toMatchObject({
      colour: 'orange',
      label: 'Action required',
    });
  });
});
