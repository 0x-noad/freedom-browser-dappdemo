// The wallet beside the specification (SPEC.md §6.14): the shipped prompts,
// for a dapp that also has a record and a details page.
(function () {
  const dapp = window.dapp;
  const eth = window.ethereum;
  const { group } = window.lab;
  document.querySelector('#detect').innerHTML =
    `window.dapp ${dapp ? 'present' : 'absent'}, window.ethereum ${eth ? 'present' : 'absent'}.`;
  if (dapp)
    group('Access', [
      {
        label: 'Request files',
        id: 'req',
        run: () =>
          dapp
            .requestCapabilities({ capabilities: [{ id: 'files:own' }] })
            .then((g) => g.capabilities.map((c) => c.id).join(', ')),
      },
    ]);
  if (!eth) return;
  const accounts = () => eth.request({ method: 'eth_accounts' });
  const account = async () => {
    const [a] = await accounts();
    if (!a) throw new Error('connect a wallet first');
    return a;
  };
  group('Wallet', [
    {
      label: 'Connect a wallet',
      id: 'connect',
      run: () => eth.request({ method: 'eth_requestAccounts' }),
    },
    {
      label: 'Accounts and chain',
      run: async () =>
        `${(await accounts()).join(', ') || 'not connected'} on ${await eth.request({ method: 'eth_chainId' })}`,
    },
    {
      label: 'Ask for a signature',
      id: 'sign',
      run: async () =>
        eth.request({
          method: 'personal_sign',
          params: ['0x48656c6c6f2066726f6d207468652077616c6c65742064617070', await account()],
        }),
    },
    {
      label: 'Ask for a transaction of 0',
      hint: 'Reject it: the point is the prompt',
      run: async () => {
        const a = await account();
        return eth.request({
          method: 'eth_sendTransaction',
          params: [{ from: a, to: a, value: '0x0' }],
        });
      },
    },
  ]);
})();
