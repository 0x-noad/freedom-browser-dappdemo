// Reads the pages the gallery saved. They are a browser's own serialisation
// (capture.js, `outerHTML`): every attribute value in double quotes, every
// `<` of text escaped; this reads that and nothing looser, so the gallery
// needs no HTML parser of its own.

'use strict';

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const RAW = new Set(['style', 'script']);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] === '#')
      return String.fromCodePoint(
        name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      );
    return ENTITIES[name.toLowerCase()] ?? all;
  });

/** `{ tag, attrs, children }`, a text node being a string. */
function parse(html) {
  const root = { tag: '#document', attrs: {}, children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const token =
    /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z][\w:-]*)\s*>|<([a-z][\w:-]*)((?:\s+[^\s"'=<>/]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  let m;
  while ((m = token.exec(html))) {
    if (m[1]) {
      const name = m[1].toLowerCase();
      const at = stack.map((n) => n.tag).lastIndexOf(name);
      if (at > 0) stack.length = at;
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const attrs = {};
      for (const a of m[3].matchAll(/([^\s"'=<>/]+)(?:="([^"]*)")?/g))
        attrs[a[1]] = decode(a[2] || '');
      const node = { tag, attrs, children: [] };
      top().children.push(node);
      if (VOID.has(tag)) continue;
      if (RAW.has(tag)) {
        const end = html.toLowerCase().indexOf(`</${tag}`, token.lastIndex);
        node.children.push(html.slice(token.lastIndex, end < 0 ? html.length : end));
        token.lastIndex = end < 0 ? html.length : end;
      }
      stack.push(node);
    } else if (m[4]) top().children.push(decode(m[4]));
  }
  return root;
}

/** Every element under `node`, itself first, with its ancestors. */
function* elements(node, ancestors = []) {
  if (typeof node === 'string') return;
  yield { node, ancestors };
  const next = [...ancestors, node];
  for (const child of node.children) yield* elements(child, next);
}

const find = (root, test) => {
  for (const { node } of elements(root)) if (test(node)) return node;
  return null;
};

const textOf = (node) => (typeof node === 'string' ? node : node.children.map(textOf).join(''));

const classes = (node) => (node.attrs.class || '').split(/\s+/).filter(Boolean);
/** Not drawn where it stands: the `hidden` attribute, or the app's `hidden` class. */
const isHidden = (node) => 'hidden' in node.attrs || classes(node).includes('hidden');

// The attributes that put words on screen, or say them, and how.
const WORDED = {
  title: 'tooltip',
  'aria-label': 'accessible name',
  placeholder: 'placeholder',
  alt: 'alternative text',
};

const tidy = (text) => text.replace(/\s+/g, ' ').trim();

// The glyph of an (i) button is drawn, but it is not a word of the line the button sits in.
const isGlyph = (node) => classes(node).includes('dapps-info');

/** The words of an element as a reader has them: its text, without its (i) glyphs and without what is hidden inside it. */
function wordsOf(node) {
  if (typeof node === 'string') return node;
  if (RAW.has(node.tag) || node.tag === 'svg' || isGlyph(node)) return '';
  return node.children
    .filter((c) => typeof c === 'string' || !isHidden(c))
    .map(wordsOf)
    .join('');
}

/** The element a surface's words and controls are read under: the gallery's root, or the element `test` names in it. */
function rootOf(doc, test = null) {
  const root = find(doc, (n) => 'data-gallery-root' in n.attrs);
  return root && test ? find(root, (n) => n.attrs['data-test'] === test) : root;
}

/**
 * The parts of a saved page a state names as the dApps work's (each by its id
 * or its data-test), as one root: the rest of such a page is upstream's.
 */
function partsOf(doc, names) {
  const root = rootOf(doc);
  if (!root) return null;
  const children = names.map((name) =>
    find(root, (n) => n.attrs.id === name || n.attrs['data-test'] === name)
  );
  const missing = names.filter((_, i) => !children[i]);
  if (missing.length) throw new Error(`the saved page has no ${missing.join(', ')}`);
  return { tag: '#parts', attrs: {}, children };
}

/**
 * Walks the words under `root`. `visit` hears, top down:
 *
 *   { kind: 'element', text, node, test, drawn }  an element of several parts, with its words as one line
 *   { kind: 'text', text, node, test, drawn, pre } a run of text, and the element it sits in
 *   { kind: 'attribute', text, as, test, drawn }  a tooltip, an accessible name, a placeholder
 *
 * `test` is the `data-test` of the element or of its nearest ancestor that
 * has one; `drawn` is false inside a part that is in the page but not shown.
 * `visit` returning true for an element says its words are accounted for as
 * that one line: its runs of text are then not visited (its attributes and
 * those of its descendants still are). `skip(node)` leaves a subtree out.
 */
function walkWords(root, visit, skip = () => false) {
  const walk = (node, ctx) => {
    if (typeof node === 'string') {
      const text = ctx.pre ? node.replace(/^\n+|\s+$/g, '') : tidy(node);
      if (text && !ctx.covered)
        visit({
          kind: 'text',
          text,
          node: ctx.node,
          test: ctx.test,
          drawn: ctx.drawn,
          pre: ctx.pre,
        });
      return;
    }
    if (RAW.has(node.tag) || node.tag === 'svg' || skip(node)) return;
    const next = {
      node,
      test: node.attrs['data-test'] || ctx.test,
      drawn: ctx.drawn && !isHidden(node),
      pre: ctx.pre || node.tag === 'pre' || node.tag === 'textarea',
      covered: ctx.covered,
    };
    for (const [name, as] of Object.entries(WORDED)) {
      const text = (node.attrs[name] || '').trim();
      if (text) visit({ kind: 'attribute', text, as, node, test: next.test, drawn: next.drawn });
    }
    // The parts that have words, hidden ones apart: one part is read as itself.
    const parts = node.children.filter((c) =>
      typeof c === 'string' ? c.trim() : !isHidden(c) && tidy(wordsOf(c))
    );
    if (!next.covered && !next.pre && parts.length > 1) {
      const text = tidy(wordsOf(node));
      if (text && visit({ kind: 'element', text, node, test: next.test, drawn: next.drawn }))
        next.covered = true;
    }
    // A hidden part is no part of its element's line: it is read on its own.
    for (const child of node.children)
      walk(
        child,
        typeof child !== 'string' && isHidden(child) ? { ...next, covered: false } : next
      );
  };
  if (root) walk(root, { node: null, test: null, drawn: true, pre: false, covered: false });
}

const CONTROLS = new Set(['button', 'input', 'select', 'textarea', 'a', 'summary']);
/** The controls under `root`: `{ test, id, tag, type, classes, label, within, drawn, disabled }`. */
function controls(root, skip = () => false) {
  const out = [];
  if (!root) return out;
  for (const { node, ancestors } of elements(root)) {
    const role = node.attrs.role;
    if (
      !CONTROLS.has(node.tag) &&
      role !== 'button' &&
      role !== 'switch' &&
      !('aria-expanded' in node.attrs)
    )
      continue;
    if (skip(node) || ancestors.some(skip)) continue;
    out.push({
      test: node.attrs['data-test'] || null,
      id: node.attrs.id || null,
      tag: node.tag,
      type: node.attrs.type || null,
      classes: classes(node),
      label: (node.attrs['aria-label'] || tidy(wordsOf(node)) || node.attrs.title || '').slice(
        0,
        80
      ),
      within:
        [...ancestors].reverse().find((a) => a.attrs['data-test'])?.attrs['data-test'] || null,
      drawn: !isHidden(node) && !ancestors.some(isHidden),
      disabled: 'disabled' in node.attrs,
    });
  }
  return out;
}

/** The entry capture.js wrote into the page's head. */
function entryOf(doc) {
  const meta = find(doc, (n) => n.tag === 'meta' && n.attrs.name === 'dapps-gallery');
  return meta ? JSON.parse(meta.attrs.content) : null;
}

module.exports = {
  parse,
  elements,
  find,
  textOf,
  classes,
  rootOf,
  partsOf,
  walkWords,
  controls,
  entryOf,
  isHidden,
};
