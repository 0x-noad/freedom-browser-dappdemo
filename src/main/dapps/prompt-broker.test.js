const { PromptBroker } = require('./prompt-broker');

function host(id) {
  const sent = [];
  return { id, sent, isDestroyed: () => false, send: (c, p) => sent.push([c, p]) };
}
function guest(id, h) {
  return { id, hostWebContents: h, on: () => {} };
}

describe('PromptBroker', () => {
  test('only the window that drew the sheet may answer it', async () => {
    const broker = new PromptBroker();
    const h1 = host(1);
    const p = broker.request(guest(10, h1), 'consent', {});
    const token = h1.sent[0][1].token;
    expect(broker.answer(token, { outcome: 'add' }, 2)).toBe(false);
    expect(broker.isBusy(h1)).toBe(true);
    expect(broker.answer('not-a-token', { outcome: 'add' }, 1)).toBe(false);
    expect(broker.answer(token, { outcome: 'add' }, 1)).toBe(true);
    await expect(p).resolves.toEqual({ outcome: 'add' });
    expect(broker.isBusy(h1)).toBe(false);
  });

  test('one sheet per window; a second request in the same window is sheet_busy', async () => {
    const broker = new PromptBroker();
    const h1 = host(1);
    const p = broker.request(guest(10, h1), 'consent', {});
    await expect(broker.request(guest(11, h1), 'consent', {})).rejects.toMatchObject({
      data: { reason: 'sheet_busy' },
    });
    broker.cancelForGuest(10, 'navigated');
    await expect(p).rejects.toMatchObject({ data: { reason: 'navigated' } });
    expect(h1.sent.at(-1)[0]).toBe('dapps:prompt-withdrawn');
  });

  test('settling a kind from elsewhere answers the call and tells the window', async () => {
    const broker = new PromptBroker();
    const h1 = host(1);
    const h2 = host(2);
    const unlock = broker.request(guest(10, h1), 'unlock', {});
    const sheet = broker.request(guest(11, h2), 'consent', {});
    expect(broker.settleKind('unlock', { outcome: 'unlocked' })).toBe(1);
    await expect(unlock).resolves.toEqual({ outcome: 'unlocked' });
    expect(h1.sent.at(-1)).toEqual([
      'dapps:prompt-withdrawn',
      { token: h1.sent[0][1].token, reason: 'settled' },
    ]);
    expect(h2.sent).toHaveLength(1);
    broker.cancelForGuest(11, 'navigated');
    await expect(sheet).rejects.toMatchObject({ data: { reason: 'navigated' } });
  });
});
