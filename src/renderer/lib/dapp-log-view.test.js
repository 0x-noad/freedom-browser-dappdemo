// The log page's filters (SPEC.md §10.9; board R2-18A): by type, by provider
// and a search over the dApp's name and key and the row's text. The view is a
// classic script the chrome and the internal pages both load; the matching is
// pure, so it runs here without a document.

const view = require('../pages/scripts/dapp-log-view.js');

const visit = {
  kind: 'visit',
  id: 'v1',
  time: 1,
  end: null,
  dapp: { key: 'fieldnotes.eth', name: 'Field Notes', version: '1.4.0' },
  actions: 3,
  entries: [
    {
      type: 'dapp',
      provider: 'files',
      action: 'files_write',
      target: 'trip/day-3.md',
      count: 2,
      outcome: 'ok',
      via: 'grant',
      detail: { mark: 'private' },
    },
    {
      type: 'dapp',
      provider: 'swarm',
      action: 'swarm_writeFeedEntry',
      target: 'journal',
      outcome: 'refused',
      via: 'prompt',
    },
  ],
};
const change = {
  kind: 'change',
  id: 'e2',
  time: 2,
  event: 'update-approved',
  by: 'user',
  dapp: { key: 'ledger.eth', name: 'Ledger Lite' },
  detail: { fromVersion: '1.2.0', toVersion: '1.3.0' },
};
const agent = {
  kind: 'agent',
  id: 'e3',
  time: 3,
  event: 'switch',
  detail: { switch: 'read', on: true },
};
const session = { kind: 'session', id: 'e4', time: 4, event: 'locked' };
const rows = [visit, change, agent, session];
const kinds = (filter) => rows.filter((r) => view.rowMatches(r, filter)).map((r) => r.kind);

describe('the session log page’s filters', () => {
  test('no filter, and an empty search, pass every row', () => {
    expect(kinds(null)).toEqual(['visit', 'change', 'agent', 'session']);
    expect(kinds({ type: '', provider: '', search: '   ' })).toHaveLength(4);
  });

  test('by type: dApp, Change, Agent, Session', () => {
    expect(kinds({ type: 'visit' })).toEqual(['visit']);
    expect(kinds({ type: 'change' })).toEqual(['change']);
    expect(kinds({ type: 'agent' })).toEqual(['agent']);
    expect(kinds({ type: 'session' })).toEqual(['session']);
  });

  test('by provider: the rows with an entry of that provider', () => {
    expect(kinds({ provider: 'swarm' })).toEqual(['visit']);
    expect(kinds({ provider: 'radicle' })).toEqual([]);
  });

  test('the search matches the dApp’s name and its key, whatever the case', () => {
    expect(kinds({ search: 'field notes' })).toEqual(['visit']);
    expect(kinds({ search: 'FIELDNOTES.eth' })).toEqual(['visit']);
    expect(kinds({ search: 'ledger' })).toEqual(['change']);
    expect(kinds({ search: '.eth' })).toEqual(['visit', 'change']);
  });

  test('the search matches a row’s own text and its entries’ lines', () => {
    // What a change says, in the words the log shows.
    expect(kinds({ search: 'v1.2.0' })).toEqual(['change']);
    expect(kinds({ search: 'identity locked' })).toEqual(['session']);
    expect(kinds({ search: 'shared read on' })).toEqual(['agent']);
    // A call inside a visit: its method, its target, how it ended.
    expect(kinds({ search: 'files_write' })).toEqual(['visit']);
    expect(kinds({ search: 'day-3' })).toEqual(['visit']);
    expect(kinds({ search: 'refused' })).toEqual(['visit']);
    expect(kinds({ search: 'nothing-like-this' })).toEqual([]);
  });

  test('every word must match, and the search works with the other filters', () => {
    expect(kinds({ search: 'field journal' })).toEqual(['visit']);
    expect(kinds({ search: 'field ledger' })).toEqual([]);
    expect(kinds({ search: 'field', type: 'change' })).toEqual([]);
    expect(kinds({ search: 'field', provider: 'files' })).toEqual(['visit']);
  });

  test('the new entries read in words', () => {
    expect(view.changeText({ event: 'agent-control', detail: { on: false } })).toBe(
      'Freedom Agent control turned off'
    );
    expect(view.changeText({ event: 'data-exported', detail: { what: 'log' } })).toBe(
      'session log exported'
    );
    expect(view.changeText({ event: 'safe-copied', detail: { kind: 'json', size: 41 } })).toBe(
      'a safe value copied to the clipboard (41 B)'
    );
  });

  test('a row’s actions in freedom://files read in words', () => {
    expect(
      view.changeText({ event: 'file-published', detail: { name: 'note.txt', provider: 'swarm' } })
    ).toBe('note.txt published to Swarm from freedom://files');
    expect(view.changeText({ event: 'file-published', detail: {} })).toBe(
      'a file published to Swarm from freedom://files'
    );
    expect(
      view.changeText({ event: 'file-copied', detail: { name: 'p.txt', size: 4710, mark: 'private' } })
    ).toBe('p.txt copied to the clipboard in freedom://files (private, 4.6 KB)');
    expect(view.changeText({ event: 'file-copied', detail: { name: 'p.txt' } })).toBe(
      'p.txt copied to the clipboard in freedom://files'
    );
  });
});
