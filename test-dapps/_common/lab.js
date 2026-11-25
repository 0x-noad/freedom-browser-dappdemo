// A button-per-action harness for the fixtures the manual guide uses
// (prompts, reader, changing, wallet, signed, legacy): each button runs one
// call and writes its outcome as a line, newest first, so the person testing
// sees what the dapp was told next to what the browser showed.
//
//   lab.group('Safe', [{ label: 'Set a key', run: () => dapp.safe.set(…) }])
//
// `delay: 5` starts the call five seconds after the press, so there is time
// to switch to another tab.
(function () {
  const line = (text, cls) => {
    const log = document.querySelector('#log');
    const p = document.createElement('p');
    p.className = cls || '';
    p.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
    log.prepend(p);
    return p;
  };
  const show = (v) => {
    if (v === undefined) return 'done';
    if (typeof v === 'string') return v;
    const s = JSON.stringify(v, (k, x) => (x instanceof Uint8Array ? `${x.length} bytes` : x));
    return s.length > 300 ? `${s.slice(0, 300)}…` : s;
  };
  const error = (e) =>
    `${e && e.code !== undefined ? e.code : ''} ${(e && e.data && e.data.reason) || ''} ${(e && e.message) || e}`.trim();

  async function run(action) {
    if (action.delay) {
      line(`${action.label}: starts in ${action.delay} s, switch tabs now`, 'wait');
      await new Promise((r) => setTimeout(r, action.delay * 1000));
    }
    const pending = line(`${action.label}: waiting for an answer`, 'wait');
    try {
      const v = await action.run();
      pending.className = 'pass';
      pending.textContent = `${new Date().toLocaleTimeString()}  ${action.label}: ${show(v)}`;
    } catch (e) {
      pending.className = 'fail';
      pending.textContent = `${new Date().toLocaleTimeString()}  ${action.label}: ${error(e)}`;
    }
  }

  function group(title, actions) {
    const box = document.createElement('section');
    box.className = 'card';
    const h = document.createElement('h2');
    h.textContent = title;
    const row = document.createElement('div');
    row.className = 'row';
    for (const action of actions) {
      const b = document.createElement('button');
      b.textContent = action.label;
      if (action.hint) b.title = action.hint;
      if (action.id) b.id = action.id;
      b.onclick = () => run(action);
      row.appendChild(b);
    }
    box.append(h, row);
    document.querySelector('#groups').appendChild(box);
  }

  window.lab = { group, line, show, error };
})();
