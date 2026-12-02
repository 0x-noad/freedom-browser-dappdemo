// A button-per-action harness for the fixtures the manual guide uses
// (prompts, reader, changing, wallet, signed, legacy): each button runs one
// call and writes its outcome as a line, newest first, so the person testing
// sees what the dapp was told next to what the browser showed.
//
//   lab.group('Safe', [{ label: 'Set a key', run: () => dapp.safe.set(…) }])
//
// `delay: 5` starts the call five seconds after the press, so there is time
// to switch to another tab.
//
// The address can press for the person, so a list of surfaces (the guide's
// surfaces.html) opens a fixture on the call that raises one:
//   #run=<id>[,<id>…]   presses those buttons once the page has loaded, each
//                       after the one before it has its answer
//   #mark=<id>          outlines a button and scrolls to it, for a call the
//                       browser only asks about after a press of the person's
//                       own (the storage prompt, providers/files.md §8.8)
// Only a button given an `id` can be named.
(function () {
  const byId = new Map();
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
      if (action.id) {
        b.id = action.id;
        byId.set(action.id, action);
      }
      b.onclick = () => run(action);
      row.appendChild(b);
    }
    box.append(h, row);
    document.querySelector('#groups').appendChild(box);
  }

  /**
   * Asks for `ids` so that a sheet shows whatever is held: a request for
   * exactly what is held is answered without one, so the last of them is
   * given up first.
   */
  async function again(dapp, ids) {
    const last = ids[ids.length - 1];
    const now = await dapp.getCapabilities();
    if (now.capabilities.some((c) => c.id === last))
      await dapp.relinquish({ capabilities: [last] });
    return dapp.requestCapabilities({ capabilities: ids.map((id) => ({ id })) });
  }

  const named = (name) =>
    (new URLSearchParams(location.hash.slice(1)).get(name) || '').split(',').filter(Boolean);

  async function fromAddress() {
    for (const id of named('mark')) {
      const b = byId.has(id) && document.getElementById(id);
      if (!b) {
        line(`#mark=${id}: no such button here`, 'fail');
        continue;
      }
      b.style.outline = '3px solid #f97316';
      b.style.outlineOffset = '3px';
      b.scrollIntoView({ block: 'center' });
      line(`Press “${byId.get(id).label}”, the outlined button`, 'wait');
    }
    for (const id of named('run')) {
      if (byId.has(id)) await run(byId.get(id));
      else line(`#run=${id}: no such button here`, 'fail');
    }
  }
  // Every fixture builds its groups while the page is parsed.
  window.addEventListener('load', fromAddress);
  window.addEventListener('hashchange', fromAddress);

  window.lab = { group, line, show, error, again };
})();
