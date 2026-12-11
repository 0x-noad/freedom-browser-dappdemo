// Builds what the gallery says about its states, from the pages it saved
// (docs/dapps-gallery/<surface>/<state>.html, each carrying its own entry):
//
//   index.json      every state, and the states no run reaches (unreached.js)
//   index.html      a contact sheet of every state
//   strings.json    the message catalogue (strings.js and the registry),
//                   with where each string was seen
//   controls.json   what each control does (controls.js)
//   README.md       what the folder is, and whose the copied stylesheets are
//
// It fails when a saved page shows words the catalogue does not have, or a
// control the catalogue does not describe: the catalogue is then out of date.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse, rootOf, partsOf, walkWords, controls, classes, entryOf } = require('./html');
const scope = require('./scope');
const cast = require('./cast');
const { readPin, specAtPin } = require('../dappspec');

const REPO = path.resolve(__dirname, '..', '..', '..');
const OUT = path.join(REPO, 'docs', 'dapps-gallery');
const rel = (file) => path.relative(REPO, file).split(path.sep).join('/');
const json = (file, value) =>
  fs.writeFileSync(path.join(OUT, file), `${JSON.stringify(value, null, 2)}\n`);

// The surfaces, in the order S24 lists them, each with a line about it.
const SURFACES = [
  ['indicator', 'The dApp label in the address bar (SPEC §10.1)'],
  ['pane', 'The dApps pane at rest (SPEC §10.2, §10.7, §10.8)'],
  ['sheet-consent', 'Add dApp and Permissions update (SPEC §6.5)'],
  ['sheet-update', 'The update notice (SPEC §5.3)'],
  ['sheet-update-failed', 'Update failed: a build that cannot be read (SPEC §5.6)'],
  ['sheet-key-change', 'Signing key changed (SPEC §5.7)'],
  ['sheet-remove', 'Remove dApp (SPEC §8.4)'],
  ['prompt-per-call', 'Per-call prompts (SPEC §6.2, §10.10)'],
  ['prompt-custody', 'Prompts on a tab Freedom Agent holds (SPEC §9.2, §10.10)'],
  ['prompt-storage', 'The storage prompt (providers/files.md §8.8)'],
  ['unlock', 'The unlock prompt and the create identity step (SPEC §6.11, §6.4)'],
  ['launcher', 'freedom://dapps (SPEC §10.3)'],
  ['details', 'freedom://dapps/<key> (SPEC §10.4)'],
  ['files', 'freedom://files (SPEC §10.5)'],
  ['log', 'freedom://dapps/log (SPEC §10.9)'],
  ['other', 'Elsewhere'],
];
const SURFACE_ORDER = new Map(SURFACES.map(([name], i) => [name, i]));

// -- the saved pages ----------------------------------------------------------

function readStates() {
  const states = [];
  for (const surface of fs.readdirSync(OUT).sort()) {
    const dir = path.join(OUT, surface);
    if (surface === 'css' || !fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.endsWith('.html')) continue;
      const doc = parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const entry = entryOf(doc);
      if (!entry)
        throw new Error(`${surface}/${file} carries no entry: it was not written by this gallery`);
      for (const f of Object.values(entry.files))
        if (!fs.existsSync(path.join(OUT, f))) throw new Error(`${entry.id}: ${f} is missing`);
      const root = entry.own ? partsOf(doc, entry.own) : rootOf(doc, scope.ROOTS[entry.surface]);
      if (!root)
        throw new Error(
          `${entry.id}: the saved page has no ${scope.ROOTS[entry.surface] || 'root'}`
        );
      states.push({ entry, root });
    }
  }
  const rank = (e) => `${String(SURFACE_ORDER.get(e.surface) ?? 99).padStart(2, '0')}:${e.order}`;
  return states.sort((a, b) => rank(a.entry).localeCompare(rank(b.entry)));
}

// -- index.json, index.html ---------------------------------------------------

function buildIndex(states, unreached) {
  const ids = new Set(states.map((s) => s.entry.id));
  const variants = new Map();
  for (const { entry } of states) {
    if (!entry.variantOf) continue;
    if (!ids.has(entry.variantOf))
      throw new Error(`${entry.id}: a variant of ${entry.variantOf}, which is not a state`);
    variants.set(entry.variantOf, [...(variants.get(entry.variantOf) || []), entry.id]);
  }
  for (const u of unreached)
    for (const field of ['surface', 'state', 'what', 'drawnBy', 'why'])
      if (!u[field])
        throw new Error(`unreached.js: an entry without ${field}: ${JSON.stringify(u)}`);
  const used = SURFACES.filter(
    ([name]) =>
      states.some((s) => s.entry.surface === name) || unreached.some((u) => u.surface === name)
  );
  return {
    about:
      'Every state of the dApps surfaces the gallery captured (npm run dapps:gallery). Paths are relative to this file. A state is three files: a screenshot in each theme and the surface’s rendered DOM as a page that opens on its own (dark as it stands; data-theme="light" on <html> for light).',
    // The specification's commit (dappspec.ref) these surfaces implement:
    // the text the gallery was captured against (the spec's S34).
    specification: readPin(),
    window: [1200, 800],
    selfCheck: {
      threshold: 0.15,
      maxDiffPixelRatio: 0.002,
      as: 'test-e2e/renderer-screenshots.spec.js',
    },
    surfaces: used.map(([surface, title]) => ({
      surface,
      title,
      states: states.filter((s) => s.entry.surface === surface).length,
      unreached: unreached.filter((u) => u.surface === surface).length,
    })),
    states: states.map(({ entry }) => {
      const { order: _order, ...rest } = entry;
      return { ...rest, ...(variants.has(entry.id) ? { variants: variants.get(entry.id) } : {}) };
    }),
    unreached: unreached.map((u) => ({ id: `${u.surface}/${u.state}`, ...u })),
  };
}

const esc = (v) =>
  String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function contactSheet(index) {
  const card = (s) => `
<article class="state${s.variantOf ? ' variant' : ''}" id="${esc(s.id)}">
  <div class="shots"><a href="${esc(s.files.dark)}"><img loading="lazy" src="${esc(s.files.dark)}" alt="${esc(s.id)}, dark"></a><a href="${esc(s.files.light)}"><img loading="lazy" src="${esc(s.files.light)}" alt="${esc(s.id)}, light"></a></div>
  <h3>${esc(s.title)}</h3>
  <p class="id"><a href="${esc(s.files.html)}">${esc(s.id)}.html</a>${s.variantOf ? ` · a variant of <a href="#${esc(s.variantOf)}">${esc(s.variantOf)}</a>` : ''}${s.viewport ? ` · window ${s.viewport.join('×')}` : ''}</p>
  <details><summary>How it is reached</summary><p>${esc(s.reach)}</p>${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}</details>
  <p class="refs">${esc(s.spec.join(' · '))}${s.rows.length ? ` · FEEDBACK ${esc(s.rows.join(', '))}` : ''}</p>
</article>`;
  const missing = (u) => `
<li><b>${esc(u.id)}</b>: ${esc(u.what)}<br><span class="by">Drawn by ${esc(u.drawnBy)}.</span> ${esc(u.why)}${u.rows?.length ? ` <span class="by">FEEDBACK ${esc(u.rows.join(', '))}.</span>` : ''}</li>`;
  const section = (surface) => {
    const states = index.states.filter((s) => s.surface === surface.surface);
    const unreached = index.unreached.filter((u) => u.surface === surface.surface);
    return `
<section id="${esc(surface.surface)}">
<h2>${esc(surface.surface)}/ <small>${esc(surface.title)} · ${states.length} states</small></h2>
<div class="grid">${states.map(card).join('')}
</div>${unreached.length ? `\n<h4>Not reached</h4>\n<ul class="unreached">${unreached.map(missing).join('')}\n</ul>` : ''}
</section>`;
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>The dApps surfaces: every state</title>
<style>
:root { color-scheme: light dark; --line: #8884; --dim: #888; }
body { font: 14px/1.45 system-ui, sans-serif; margin: 24px; }
h1 { font-size: 22px; } h2 { font-size: 18px; margin: 40px 0 12px; border-bottom: 1px solid var(--line); padding-bottom: 6px; }
h2 small { font-weight: normal; color: var(--dim); font-size: 13px; }
h3 { font-size: 13px; margin: 8px 0 2px; } h4 { margin: 24px 0 6px; }
nav a { margin-right: 12px; white-space: nowrap; }
.grid { display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; }
.state { width: 330px; } .state.variant { opacity: 0.92; }
.shots { display: flex; gap: 6px; align-items: flex-start; }
.shots img { width: 162px; height: auto; border: 1px solid var(--line); display: block; }
.id, .refs, .by { color: var(--dim); font-size: 12px; margin: 2px 0; } .id { font-family: ui-monospace, monospace; }
details { font-size: 12px; } details p { margin: 4px 0; } .note { font-style: italic; }
.unreached li { margin: 6px 0; max-width: 900px; }
</style>
</head>
<body>
<h1>The dApps surfaces: every state</h1>
<p>${index.states.length} states of ${index.surfaces.length} surfaces, each in dark (left) and light (right). A screenshot opens at full size; the name under it opens the surface’s saved page. The same list, for a program, is <a href="index.json">index.json</a>; the words on these surfaces are in <a href="strings.json">strings.json</a> and their controls in <a href="controls.json">controls.json</a>.</p>
<nav>${index.surfaces.map((s) => `<a href="#${esc(s.surface)}">${esc(s.surface)} (${s.states})</a>`).join('')}</nav>
${index.surfaces.map(section).join('\n')}
</body>
</html>
`;
}

// -- strings.json -------------------------------------------------------------

const plainOf = (text) => text.replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]*)\*\*/g, '$1');
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const loose = (s) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/ /g, ' ');

// What a {brace} stands for on a page, by its name: a count is digits, a size a figure and its unit.
const FILLED = {
  count: '[\\d,]+',
  shown: '[\\d,]+',
  total: '[\\d,]+',
  size: '[\\d.]+ (?:B|KB|MB|GB|TB)',
};
const BRACE = /\{([a-zA-Z]+)\}/g;

/**
 * How the catalogue's texts are recognised on a page: `find(text, test)` is
 * the entries that read `text`. A text with nothing to fill in is itself; one
 * with {braces} is a pattern; one that is only {braces} is recognised nowhere
 * unless its entry says how (`pattern`). Where an entry names its places
 * (`in`), it stands for the text there before any entry that names none. A
 * place is a data-test (`dlog-entry`), a class of the element the text is in
 * (`.dlog-text`), or both (`dlog-entry.dlog-dim`).
 */
const placesOf = (w) => {
  const own = w.node ? classes(w.node) : [];
  return new Set([w.test, ...own.map((c) => `.${c}`), ...own.map((c) => `${w.test || ''}.${c}`)]);
};
function recogniser(entries) {
  const exact = new Map();
  const patterns = [];
  for (const e of entries) {
    const plain = loose(plainOf(e.text));
    if (e.pattern) patterns.push({ e, re: e.pattern });
    else if (!BRACE.test(plain)) exact.set(plain, [...(exact.get(plain) || []), e]);
    else if (plain.replace(BRACE, '').replace(/\W/g, '').length >= 2) {
      let source = '';
      let last = 0;
      for (const m of plain.matchAll(BRACE)) {
        source += `${reEscape(plain.slice(last, m.index))}(${FILLED[m[1]] || '.{1,400}?'})`;
        last = m.index + m[0].length;
      }
      patterns.push({ e, re: new RegExp(`^${source}${reEscape(plain.slice(last))}$`, 's') });
    }
    BRACE.lastIndex = 0;
  }
  const cache = new Map();
  return (text, w) => {
    if (!cache.has(text)) {
      // A line under a sheet's header is drawn with "…" after it.
      const bare = text.endsWith('…') ? text.slice(0, -1) : null;
      cache.set(text, [
        ...(exact.get(text) || []),
        ...((bare !== null && exact.get(bare)) || []),
        ...patterns.filter((p) => p.re.test(text)).map((p) => p.e),
      ]);
    }
    const hits = cache.get(text);
    const places = placesOf(w);
    const placed = hits.filter((e) => e.in && e.in.some((p) => places.has(p)));
    return placed.length ? placed : hits.filter((e) => !e.in);
  };
}

function registryStrings() {
  const registry = JSON.parse(
    fs.readFileSync(path.join(REPO, 'src/main/dapps/registry.json'), 'utf8')
  );
  const source = 'src/main/dapps/registry.json';
  const out = [];
  const add = (id, text, pointer, more = {}) => {
    if (typeof text !== 'string' || !text) return;
    out.push({ id, text, source, registry: pointer, ...more });
  };
  for (const [p, meta] of Object.entries(registry.providers))
    add(`provider.${p}.name`, meta.displayName, `providers.${p}.displayName`, {
      when: 'the provider’s tag, wherever a row, a prompt or a tile names its provider',
    });
  registry.capabilities.forEach((c, i) => {
    const at = `capabilities[${i}]`;
    add(`capability.${c.id}.consent`, c.consentString, `${at}.consentString`, {
      when: `the row of ${c.id} on a sheet, a notice and the details page`,
    });
    add(`capability.${c.id}.info`, c.info, `${at}.info`, {
      when: `under the row of ${c.id}, once its (i) is clicked`,
    });
    add(`capability.${c.id}.autoApproveInfo`, c.autoApproveInfo, `${at}.autoApproveInfo`, {
      when: `under Auto-approve on a prompt for ${c.id}, once its (i) is clicked; and the (i) of its switch on the details page`,
    });
  });
  for (const [k, v] of Object.entries(registry.promptStrings))
    add(`prompt.shared.${k}`, v, `promptStrings.${k}`, { when: 'every prompt for a call' });
  for (const [k, v] of Object.entries(registry.custodySettings)) {
    add(`agent-setting.${k}.label`, v.label, `custodySettings.${k}.label`, {
      when: 'the dApp’s details page, Settings',
    });
    add(`agent-setting.${k}.help`, v.help, `custodySettings.${k}.help`, {
      when: 'the dApp’s details page, Settings',
    });
    add(`agent-setting.${k}.info`, v.info, `custodySettings.${k}.info`, {
      when: 'under Auto-approve on a file prompt of a tab Freedom Agent holds, once its (i) is clicked; and the (i) of the setting on the details page',
    });
  }
  const seen = new Set();
  registry.prompts.forEach((p, i) => {
    const at = `prompts[${i}]`;
    const name = `${p.kind}.${(p.methods[0] || `${p.capability}.other`).replace(/^[a-z]+_/, `${p.provider}.`)}`;
    let id = `prompt.${name}`;
    if (seen.has(id)) id += `.${i}`;
    seen.add(id);
    const when = `${p.kind} prompt for ${p.methods.join(', ') || `a ${p.capability} method with no entry of its own`}${p.when ? ` (${p.when})` : ''}`;
    add(`${id}.title`, p.title, `${at}.title`, { when: `the title of the ${when}` });
    add(`${id}.line`, p.line, `${at}.line`, {
      when: `the line under the header (drawn with “…” after it) of the ${when}`,
    });
    add(`${id}.action`, p.action, `${at}.action`, { when: `the Action of the ${when}` });
    add(`${id}.info`, p.info, `${at}.info`, {
      when: `under the Action, once its (i) is clicked, on the ${when}`,
    });
    (p.rows || []).forEach((label, r) =>
      add(`${id}.row.${label.toLowerCase().replace(/\s+/g, '-')}`, label, `${at}.rows[${r}]`, {
        when: `a row’s label on the ${when}`,
      })
    );
    add(`${id}.content`, p.content, `${at}.content`, {
      when: `the heading of the content block of the ${when}`,
    });
    add(`${id}.replaces`, p.replaces, `${at}.replaces`, {
      when: `the value of the Replaces row, when the call overwrites a file, on the ${when}`,
    });
    add(`${id}.note`, p.note, `${at}.note`, { when: `the standing note of the ${when}` });
    (p.warning || []).forEach((line, w) =>
      add(`${id}.warning.${w + 1}`, line, `${at}.warning[${w}]`, {
        when: `a line of the warning of the ${when}`,
      })
    );
    add(`${id}.infoWhenSeededByHand`, p.infoWhenSeededByHand, `${at}.infoWhenSeededByHand`, {
      when: `added to the Action’s (i) when the dApp did not seed the repository (the user seeded it by hand, or another dApp did), on the ${when}`,
    });
    if (p.info && p.infoWhenSeededByHand)
      add(
        `${id}.info.seededByHand`,
        `${p.info} ${p.infoWhenSeededByHand}`,
        `${at}.info + ${at}.infoWhenSeededByHand`,
        {
          when: `under the Action, once its (i) is clicked, when the dApp did not seed the repository (the user seeded it by hand, or another dApp did): the two joined by a space, on the ${when}`,
        }
      );
    add(`${id}.heading`, p.heading, `${at}.heading`, {
      when: `the heading over the slider of the ${when}`,
    });
    add(`${id}.headingInfo`, p.headingInfo, `${at}.headingInfo`, {
      when: `under the heading, once its (i) is clicked, on the ${when}`,
    });
    add(`${id}.needs`, p.needs, `${at}.needs`, {
      when: `beside the figure chosen, on the ${when}`,
    });
    for (const [k, v] of Object.entries(p.marks || {}))
      add(`${id}.mark.${k}`, v, `${at}.marks.${k}`, {
        when: `under a stop of the slider of the ${when}`,
      });
  });
  return out;
}

/** The words the gallery's own dApps, files and calls put on screen: not the host's. */
function fixtureRules(catalogue) {
  const literal = new Set();
  const walk = (v) => {
    if (typeof v === 'string') literal.add(loose(v));
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(cast.CAST);
  for (const id of Object.keys(cast.CAST)) literal.add(cast.keyOf(id));
  const patterns = [];
  for (const rule of catalogue.FIXTURE) {
    if (rule instanceof RegExp) patterns.push(rule);
    else literal.add(loose(rule));
  }
  return (w, text) =>
    literal.has(text) ||
    patterns.some((p) => p.test(text)) ||
    catalogue.FIXTURE_PLACES.has(w.test) ||
    (w.node && classes(w.node).some((c) => catalogue.FIXTURE_CLASSES.has(c)));
}

function buildStrings(states, catalogue) {
  const entries = [...catalogue.STRINGS, ...registryStrings()];
  const ids = new Set();
  for (const e of entries) {
    if (ids.has(e.id)) throw new Error(`strings: two entries are called ${e.id}`);
    ids.add(e.id);
    e.seen = new Map();
    e.places = new Set();
  }
  // A hand-written entry names the file its text is written in; the text must be there.
  const files = new Map();
  for (const e of catalogue.STRINGS) {
    const file = e.source;
    if (!files.has(file)) {
      const at = path.join(REPO, file);
      if (!fs.existsSync(at))
        throw new Error(`strings: ${e.id} names ${file}, which is not a file`);
      files.set(
        file,
        loose(fs.readFileSync(at, 'utf8'))
          .replace(/\\'/g, "'")
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&amp;/g, '&')
      );
    }
    if (e.composed) continue;
    // A word drawn as code is markup in one file and backticks in another: the text around it is looked up.
    for (const part of loose(e.text).split(/`[^`]*`|\{[a-zA-Z]+\}/)) {
      const piece = part.trim();
      if (piece.length >= 4 && !files.get(file).includes(piece))
        throw new Error(`strings: “${piece}” of ${e.id} is not in ${file}`);
    }
  }
  const find = recogniser(entries);
  const isFixture = fixtureRules(catalogue);
  const skip = scope.upstream;
  const unmatched = new Map();
  for (const { entry, root } of states) {
    const note = (w, text) => {
      const hits = find(text, w);
      if (!hits.length) return false;
      const place = `${w.test || ''}|${w.kind === 'attribute' ? w.as : 'text'}`;
      for (const e of hits) {
        e.places.add(place);
        if (!w.drawn) continue;
        if (!e.seen.has(place)) e.seen.set(place, new Set());
        e.seen.get(place).add(entry.id);
      }
      return true;
    };
    walkWords(
      root,
      (w) => {
        const text = loose(w.text);
        if (w.kind === 'text' && w.pre && catalogue.LINES.has(w.test)) {
          for (const line of text.split('\n'))
            if (line.trim() && !note(w, line.trim()))
              unmatched.set(`a line: ${line.trim()}`, `${entry.id} [${w.test}]`);
          return false;
        }
        if (note(w, text)) return true;
        // Facts set side by side with a mark between them: each is a string of its own.
        const joined = catalogue.JOINED.find((j) => j.kind === w.kind && placesOf(w).has(j.in));
        if (joined) {
          // The mark also ends the facts before an outcome set apart from them.
          const mark = joined.by.trim();
          const parts = text.split(joined.by).map((p) => p.trim());
          for (const whole of parts) {
            const part = mark && whole.endsWith(mark) ? whole.slice(0, -mark.length).trim() : whole;
            if (!part || note(w, part) || isFixture(w, part)) continue;
            const key = `a part: ${part}`;
            if (!unmatched.has(key)) unmatched.set(key, `${entry.id} [${w.test}]`);
          }
          return false;
        }
        // An element that is no string of its own: its parts are looked at one by one.
        if (w.kind === 'element' || isFixture(w, text)) return false;
        const key = `${w.kind === 'attribute' ? w.as : 'text'}: ${w.text}`;
        if (!unmatched.has(key)) unmatched.set(key, `${entry.id} [${w.test || 'no data-test'}]`);
        return false;
      },
      skip
    );
  }
  const unplaced = [];
  const strings = entries.map((e) => {
    const seenIn = [...new Set([...e.seen.values()].flatMap((list) => [...list]))];
    const where = [...e.places].map((k) => {
      const [test, as] = k.split('|');
      return { ...(test ? { test } : {}), as };
    });
    if (!where.length && !e.where && !e.registry) unplaced.push(e.id);
    return {
      id: e.id,
      text: e.text,
      surface: seenIn.length ? [...new Set(seenIn.map((id) => id.split('/')[0]))] : e.surface || [],
      where: where.length ? where : e.where || [],
      ...(e.when ? { when: e.when } : {}),
      source: e.source,
      ...(e.registry ? { registry: e.registry } : {}),
      states: seenIn.slice(0, 6),
      ...(seenIn.length > 6 ? { statesMore: seenIn.length - 6 } : {}),
    };
  });
  return { strings, unmatched, unplaced };
}

// -- controls.json ------------------------------------------------------------

function buildControls(states, catalogue) {
  const known = catalogue.CONTROLS.map((c) => ({
    ...c,
    match: c.test.endsWith('*') ? (t) => t.startsWith(c.test.slice(0, -1)) : (t) => t === c.test,
    seen: new Set(),
    labels: new Set(),
  }));
  const problems = new Map();
  const skip = scope.upstream;
  for (const { entry, root } of states) {
    for (const c of controls(root, skip)) {
      const hit = c.test ? known.find((k) => k.match(c.test)) : null;
      if (hit) {
        if (c.drawn) hit.seen.add(entry.id);
        if (c.drawn && c.label) hit.labels.add(c.label);
        continue;
      }
      const key = c.test
        ? `not described: ${c.test}`
        : `no data-test: <${c.tag}${c.id ? `#${c.id}` : ''}${c.classes.length ? `.${c.classes.join('.')}` : ''}> “${c.label}” in ${c.within || 'the surface'}`;
      if (!problems.has(key)) problems.set(key, entry.id);
    }
  }
  const out = known.map((k) => {
    const { match: _m, seen, labels, ...rest } = k;
    const surfaces = [...new Set([...seen].map((id) => id.split('/')[0]))];
    return {
      ...rest,
      surface: rest.surface || surfaces,
      // What the saved pages have for its label: its accessible name, else its text.
      seenAs: [...labels].slice(0, 8),
      states: [...seen].slice(0, 6),
      ...(seen.size > 6 ? { statesMore: seen.size - 6 } : {}),
    };
  });
  for (const k of known)
    if (!k.seen.size && !k.notCaptured)
      problems.set(`described, never drawn: ${k.test}`, 'say why with notCaptured, or capture it');
  return { controls: out, problems };
}

// -- README.md ------------------------------------------------------------------

function provenance() {
  const cssDir = path.join(OUT, 'css');
  const list = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const at = path.join(dir, name);
      if (fs.statSync(at).isDirectory()) walk(at);
      else list.push(path.relative(cssDir, at).split(path.sep).join('/'));
    }
  };
  if (fs.existsSync(cssDir)) walk(cssDir);
  const git = (...args) => {
    try {
      return execFileSync('git', args, {
        cwd: REPO,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).toString();
    } catch {
      return null;
    }
  };
  return list.map((file) => {
    const src = `src/renderer/${file}`;
    if (git('cat-file', '-e', `v0.8.8:${src}`) === null) return { file, whose: 'the dApps work' };
    const before = git('show', `v0.8.8:${src}`);
    const now = fs.readFileSync(path.join(cssDir, file)).toString();
    return { file, whose: before === now ? 'upstream' : 'mixed' };
  });
}

function readme(index, files) {
  const count = (whose) => files.filter((f) => f.whose === whose).length;
  return `# The dApps surface gallery

Every dApps surface, captured in every state it can be in, for the
specification to describe from what is on screen (FreedomBrowserDappSpec,
FEEDBACK row S24). Generated: \`npm run dapps:gallery\` writes this folder, and
two runs differ only where the UI changed. Nothing here is loaded by the app.

Open [index.html](index.html) to page through it.

Captured against the specification at \`${index.specification.commit}\`${index.specification.tag ? ` (\`${index.specification.tag}\`)` : ''}, the commit
\`dappspec.ref\` pins; \`index.json\` says the same as \`specification\`.

## What is here

| | |
|---|---|
| \`<surface>/<state>.dark.png\`, \`.light.png\` | The surface alone, in each theme. |
| \`<surface>/<state>.html\` | The surface’s rendered DOM as it stood, in a shell that carries the classes and attributes of its ancestors. No script runs in it, except three lines that put a scrolled box back where it was. It opens on its own and is dark as it stands; add \`data-theme="light"\` to \`<html>\` for light. Every \`data-test\` attribute of the app is kept. Its \`<meta name="dapps-gallery">\` is the state’s entry of index.json. |
| \`<surface>/img/\` | The images those pages show, named by their content. |
| \`css/\` | The app’s stylesheets the pages link, copied from \`src/renderer/\` under the same paths. |
| \`index.json\` | Every state: \`id\`, \`surface\`, \`state\`, \`title\`, \`reach\`, \`files\`, \`size\`, \`spec\`, \`rows\` (FEEDBACK rows), \`variantOf\` and \`variants\`, \`viewport\` where the window was not ${index.window.join('×')}, \`note\`. And \`unreached\`: what the code can draw that no run produces, with the function that draws it and why. |
| \`index.html\` | The contact sheet. |
| \`strings.json\` | The message catalogue: every string these surfaces can show, with \`{braces}\` for what the code fills in, where it is drawn, when, and its source. \`registry\` marks a string that comes from the specification’s \`registry.json\`. |
| \`controls.json\` | Every control by its \`data-test\`: what it does, whether it asks for the unlock, what it confirms, what it logs, when it is hidden or disabled. |

${index.states.length} states, of: ${index.surfaces.map((s) => `\`${s.surface}/\` (${s.states})`).join(', ')}.
The Activity log’s line formats are in strings.json as \`log.line.*\`, one
entry per action phrase.

## How it is made

\`test-dapps/_tools/gallery/\`: Freedom under the Playwright harness with a
clock that does not move by itself, one window size, its own dApps (the same
names, keys, versions and signing keys on every run) and no network. Each
state is screenshot in both themes; its DOM is saved; the saved page is then
opened on its own and screenshot again, and the run fails when the two differ
beyond the tolerance of \`test-e2e/renderer-screenshots.spec.js\`. The run also
fails when a page shows words that strings.json does not have, or a control
that controls.json does not describe.

A state’s \`reach\` says how it is produced. Where a step is not one a user
takes (a vault state or Freedom Agent’s hold set from the main process, a
gigabyte of files held as a record with no bytes behind it), it says so.

A page (\`launcher/\`, \`details/\`, \`files/\`, \`log/\`) is captured whole:
where it is taller than the window its screenshot is stitched from the
window scrolled down it, and \`size\` is the page’s. A state of one part of a
page (a tile, a row, a menu) is that part alone. What a system dialog shows
(a confirmation, an alert, a folder or file picker, a tooltip) is not in any
picture; its words are in strings.json and the picker is answered by a
stand-in. The clipboard is a stand-in too. In \`files/\` the publish steps
run against a node that is stood in for: nothing leaves the computer and no
postage is bought. \`other/\` runs with a test vault (its own, made for the
run) and, for Freedom Agent, a scripted model in place of a real one.

Where a page of the app is upstream Freedom’s with a dApps part in it (the
publish page, the Swarm permissions list, Freedom Agent’s approval card),
strings.json and controls.json cover the dApps part and the state’s \`note\`
says which part that is.

Three things in a saved page are not as the app held them, so that two runs
save the same page: a session’s id (\`data-session\` in the Activity log) ends
in six characters drawn at random, saved as \`000000\` (and so in a visit’s
\`data-visit\` on the details page); the address bar’s
closed list of suggestions is saved empty; and under a sheet the pane’s
Activity log, which is not on screen, is saved without its rows. A screenshot
that differs from the last run’s in no more than 16 pixels (not counting a
difference of a shade or two) is not written again, as long as its saved
page is the last run’s too.

## The Radicle icon’s size

The Radicle icon is pixel art on a grid of eleven squares a side
(providers/radicle.md §1), and SPEC §12.2 says a host should draw such an
icon at a whole number of device pixels a square where the surface allows:
11 px or 22 px. Freedom draws it 10 px high wherever it appears, to sit
with the 10 px icons of the tags beside it. That is deliberate, at the
user’s wish, and not a rounding: the pictures here show it as the app
draws it.

## Licence of the stylesheets

The files under \`css/\` are copies of the app’s own, and the app is MPL-2.0.
Compared with upstream Freedom at \`v0.8.8\`, the release this fork started
from: upstream’s unchanged, ${count('upstream')}; written for the dApps work, ${count('the dApps work')};
upstream’s with dApps changes in them, ${count('mixed')}.

| File | Whose |
|---|---|
${files.map((f) => `| \`css/${f.file}\` | ${f.whose} |`).join('\n')}

The pages and screenshots show the app’s interface, drawn by those
stylesheets; the fixture dApps in them (Field Notes, Tide Tables and the
rest) are the gallery’s own and stand for nothing real.
`;
}

// -- the specification's catalogue ---------------------------------------------

// The specification's surfaces/strings.json is the source of every string
// (its S28): this catalogue is compared with it by id and text, and every
// difference is a note of the run. A note fails nothing: a string new here
// is ahead of the specification until it is handed back, and one changed
// there is ahead of these pages until they are captured again. The
// catalogue is read at the commit dappspec.ref pins, never from the
// specification's working tree (the spec's S34; ../dappspec.js says where
// the checkout is looked for). No checkout is a note; a checkout without the
// pinned commit is an error.
function compareWithSpec(strings) {
  const spec = specAtPin();
  if (!spec) return ['not compared with the specification’s catalogue: no checkout of it to read'];
  const bytes = spec.show('surfaces/strings.json');
  if (!bytes)
    throw new Error(`the specification at ${spec.pin.commit} has no surfaces/strings.json`);
  const theirs = new Map(JSON.parse(bytes.toString('utf8')).strings.map((e) => [e.id, e.text]));
  const ours = new Map(strings.map((e) => [e.id, e.text]));
  const notes = [];
  for (const [id, text] of ours) {
    if (!theirs.has(id))
      notes.push(`here, not in the specification’s catalogue: ${id}    “${text}”`);
    else if (theirs.get(id) !== text)
      notes.push(`worded differently: ${id}    here “${text}”    there “${theirs.get(id)}”`);
  }
  for (const [id, text] of theirs)
    if (!ours.has(id)) notes.push(`in the specification’s catalogue, not here: ${id}    “${text}”`);
  return notes;
}

// -- the build ------------------------------------------------------------------

function build({ strict = true } = {}) {
  const states = readStates();
  if (!states.length) throw new Error(`no states under ${rel(OUT)}: run the gallery first`);
  const unreached = require('./unreached');
  const index = buildIndex(states, unreached);
  json('index.json', index);
  fs.writeFileSync(path.join(OUT, 'index.html'), contactSheet(index));

  const { strings, unmatched, unplaced } = buildStrings(states, require('./strings'));
  json('strings.json', {
    about:
      'Every string the dApps surfaces can put on screen. text: {braces} hold what the code fills in; a word between backticks is drawn as code, words between double asterisks in bold. where: the data-test of the element (or of its nearest ancestor that has one) and how the string is given (text, tooltip, accessible name, placeholder, confirm). registry: the string is the specification’s, at that place of registry.json. states: gallery states that show it (none: no state reaches it). in: the only places the entry is looked for (a data-test, a class written with a dot, or both). The Activity log’s lines are the entries log.line.*, one per action phrase.',
    strings,
  });
  const { controls: described, problems } = buildControls(states, require('./controls'));
  json('controls.json', {
    about:
      'Every control of the dApps surfaces, by its data-test (a name ending in * stands for a family: one per permission, per row). unlock: whether it asks for the identity to be unlocked first. confirm: what it asks before acting. log: what it writes to the activity log.',
    controls: described,
  });
  fs.writeFileSync(path.join(OUT, 'README.md'), readme(index, provenance()));

  const lines = [];
  if (unmatched.size) {
    lines.push(`${unmatched.size} strings on the saved pages are not in strings.js:`);
    for (const [text, where] of unmatched) lines.push(`  ${text}    ← ${where}`);
  }
  if (unplaced.length) {
    lines.push(
      `${unplaced.length} strings of strings.js are on no saved page and do not say where they are drawn (surface, where):`
    );
    for (const id of unplaced) lines.push(`  ${id}`);
  }
  if (problems.size) {
    lines.push(`${problems.size} controls are not as controls.js has them:`);
    for (const [what, where] of problems) lines.push(`  ${what}    ← ${where}`);
  }
  const notes = compareWithSpec(strings);
  const summary = `${states.length} states, ${index.unreached.length} unreached, ${strings.length} strings, ${described.length} controls, ${notes.length} differences from the specification’s catalogue`;
  if (lines.length && strict) throw new Error(`${lines.join('\n')}\n${summary}`);
  return { summary, lines, notes, states: states.map((s) => s.entry) };
}

module.exports = { build, OUT, REPO };

if (require.main === module) {
  try {
    const { summary, lines, notes } = build({ strict: !process.argv.includes('--report') });
    for (const line of lines) console.log(line);
    for (const note of notes) console.log(`NOTE ${note}`);
    console.log(summary);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
