const {
  setAgentPageCustody,
  onCustodyChanged,
  isAgentPage,
  custodyEpoch,
} = require('./agent-tab-custody');

describe('a page passing into and out of Agent custody is told to who listens', () => {
  test('once for each real change, with the page and whether it is now held', () => {
    const page = {};
    const heard = [];
    const stop = onCustodyChanged((contents, held) => heard.push([contents, held]));
    setAgentPageCustody(page, true);
    setAgentPageCustody(page, true);
    expect(heard).toEqual([[page, true]]);
    expect(isAgentPage(page)).toBe(true);
    expect(custodyEpoch(page)).toBe(1);
    setAgentPageCustody(page, false);
    setAgentPageCustody(page, false);
    expect(heard).toEqual([
      [page, true],
      [page, false],
    ]);
    // Nothing that is not a page, and nothing once the listener is gone.
    setAgentPageCustody(null, true);
    stop();
    setAgentPageCustody(page, true);
    expect(heard).toHaveLength(2);
    expect(custodyEpoch(page)).toBe(2);
    setAgentPageCustody(page, false);
  });

  test('a listener that throws changes nothing about custody, and the others still hear', () => {
    const page = {};
    const heard = [];
    const stops = [
      onCustodyChanged(() => {
        throw new Error('no');
      }),
      onCustodyChanged((_contents, held) => heard.push(held)),
    ];
    expect(() => setAgentPageCustody(page, true)).not.toThrow();
    expect(isAgentPage(page)).toBe(true);
    expect(heard).toEqual([true]);
    for (const stop of stops) stop();
    expect(onCustodyChanged('not a function')()).toBeUndefined();
  });
});
