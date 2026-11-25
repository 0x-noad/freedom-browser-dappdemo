/**
 * Decrypted copies for the user (providers/safe.md §8.6, providers/files.md
 * §9.3): one file per key or file in a fresh folder, and an `index.json` that
 * maps each written file to what it is. File names are the host's choice,
 * made safe for any file system; `index.json` is authoritative.
 */

const fs = require('fs');
const path = require('path');

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A name every supported file system accepts, from the user's own. */
function portableName(name) {
  const clean = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '_');
  return WINDOWS_RESERVED.test(clean) ? `_${clean}` : clean || '_';
}

/** Hands out names that differ even where case does not count; `index.json` is taken. */
function namer() {
  const taken = new Set(['index.json']);
  return (wanted) => {
    const base = portableName(wanted);
    const ext = path.extname(base);
    const stem = base.slice(0, base.length - ext.length);
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    taken.add(name.toLowerCase());
    return name;
  };
}

/** A folder of its own inside `parent`, so nothing already there is touched. */
function freshFolder(parent, wanted) {
  const base = portableName(wanted);
  for (let i = 1; ; i++) {
    const dir = path.join(parent, i === 1 ? base : `${base} (${i})`);
    try {
      fs.mkdirSync(dir, { recursive: false });
      return dir;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

function writeIndex(dir, index) {
  fs.writeFileSync(path.join(dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}

/** @param {{ key, kind, size, mtime, data: Buffer }[]} values */
function writeSafe(dir, values) {
  fs.mkdirSync(dir, { recursive: true });
  const name = namer();
  const index = {};
  for (const v of values) {
    const file = name(v.kind === 'json' ? `${v.key}.json` : v.key);
    fs.writeFileSync(path.join(dir, file), v.data);
    index[file] = { key: v.key, kind: v.kind, size: v.size, date: v.mtime };
  }
  writeIndex(dir, index);
  return values.length;
}

/**
 * Files are read one at a time, so an export never holds the pool in memory.
 * @param {{ read: () => Promise<{ entry, bytes }|null>, extra?: object }[]} items
 */
async function writeFiles(dir, items) {
  fs.mkdirSync(dir, { recursive: true });
  const name = namer();
  const index = {};
  for (const item of items) {
    const r = await item.read();
    if (!r) continue;
    const file = name(r.entry.name);
    fs.writeFileSync(path.join(dir, file), r.bytes);
    index[file] = {
      name: r.entry.name,
      author: r.entry.author ?? null,
      visibility: r.entry.visibility,
      type: r.entry.type,
      cid: r.entry.cid,
      ...item.extra,
    };
  }
  writeIndex(dir, index);
  return Object.keys(index).length;
}

module.exports = { freshFolder, writeSafe, writeFiles, portableName };
