// The specification this branch implements, at one commit (the spec's S34).
//
// `dappspec.ref` at the repository's root holds that commit's full hash and,
// on a second line, its tag (`draft-<date>`) where it has one. It changes in
// the same commit that follows a change of the specification, so every
// commit of this branch says which text it implements.
//
// Whatever is read from the specification is read at that commit, never from
// its working tree: `git -C <dir> show <pin>:<path>`, with <dir> the
// specification's checkout, `DAPPSPEC_DIR` or `../FreedomBrowserDappSpec`.
// What is checked out there, and whether it has uncommitted edits, does not
// matter. A pin that checkout does not have is an error; no checkout at all
// is `null` from `specAtPin()`, and the callers say so and go on.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const REF_FILE = path.join(REPO, 'dappspec.ref');

/** `{ commit, tag }` from `dappspec.ref`; throws when the file is missing or malformed. */
function readPin(file = REF_FILE) {
  const [commit = '', tag = ''] = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim());
  if (!/^[0-9a-f]{40}$/.test(commit))
    throw new Error(
      `${path.basename(file)}: the first line is not a full commit hash: “${commit}”`
    );
  if (tag && !/^draft-\d{4}-\d{2}-\d{2}(\.\d+)?$/.test(tag))
    throw new Error(`${path.basename(file)}: the second line is not a draft-<date> tag: “${tag}”`);
  return { commit, tag: tag || null };
}

/** Where the specification's checkout is looked for. */
const specDir = () =>
  process.env.DAPPSPEC_DIR || path.resolve(REPO, '..', 'FreedomBrowserDappSpec');

/**
 * The specification at the pin, or null when there is no checkout to read:
 * `{ dir, pin, show(path) → Buffer | null }`. `show` gives a file's bytes at
 * the pin, null for a path the commit does not have. Throws when the
 * checkout lacks the pinned commit (fetch it there).
 */
function specAtPin({ dir = specDir(), pin = readPin() } = {}) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  const git = (args) =>
    execFileSync('git', ['-C', dir, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  try {
    git(['cat-file', '-e', `${pin.commit}^{commit}`]);
  } catch {
    throw new Error(
      `the specification at ${dir} does not have the pinned commit ${pin.commit}${pin.tag ? ` (${pin.tag})` : ''}: fetch it there`
    );
  }
  const show = (file) => {
    try {
      return git(['show', `${pin.commit}:${file}`]);
    } catch {
      return null;
    }
  };
  /** The file's bytes at another commit of the specification (a copy's base), null when absent. */
  const showAt = (commit, file) => {
    try {
      return git(['show', `${commit}:${file}`]);
    } catch {
      return null;
    }
  };
  return { dir, pin, show, showAt };
}

module.exports = { readPin, specAtPin, specDir, REF_FILE };
