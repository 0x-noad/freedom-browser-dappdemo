/**
 * A small cached JSON file under the profile directory with atomic writes
 * (`.tmp` then rename), in the shape of the shipped permission stores.
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');

function createJsonStore(fileName, makeDefault) {
  let cache = null;

  const filePath = () => path.join(app.getPath('userData'), fileName);

  function load() {
    if (cache !== null) return cache;
    try {
      const p = filePath();
      if (fs.existsSync(p)) {
        cache = JSON.parse(fs.readFileSync(p, 'utf-8'));
      } else {
        cache = makeDefault();
      }
    } catch (err) {
      console.error(`[dapps] failed to load ${fileName}:`, err);
      cache = makeDefault();
    }
    return cache;
  }

  function save() {
    const p = filePath();
    const tmp = `${p}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf-8');
      fs.renameSync(tmp, p);
    } catch (err) {
      console.error(`[dapps] failed to save ${fileName}:`, err);
      throw err;
    }
  }

  /** Mutate through `fn(data)` and persist. Returns fn's result. */
  function update(fn) {
    const data = load();
    const out = fn(data);
    save();
    return out;
  }

  function reset() {
    cache = null;
  }

  return { load, save, update, reset, filePath };
}

module.exports = { createJsonStore };
