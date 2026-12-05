#!/usr/bin/env node
// The dApps surface gallery (docs/dapps-gallery/) in one command:
//
//   npm run dapps:gallery                 every state, then the index
//   npm run dapps:gallery -- --index      the index alone, from the saved pages
//   npm run dapps:gallery -- 30-sheets    the state files whose path matches,
//   npm run dapps:gallery -- -g "Remove"  or the tests whose title does
//
// A state is captured by test-dapps/_tools/gallery/ under the Playwright
// harness; the index (index.json, index.html, strings.json, controls.json,
// README.md) is built from the pages that run saved. A full run also removes
// what it no longer produces from docs/dapps-gallery/: the files of a state
// that is gone, an image no page shows. A partial run removes nothing.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const { build, OUT } = require('../test-dapps/_tools/gallery/build');

const args = process.argv.slice(2).filter((a) => a !== '--index');
const indexOnly = process.argv.includes('--index');
const full = !indexOnly && args.length === 0;

/** The files under docs/dapps-gallery/ that a run writes: states, their images, the stylesheets. */
function generated() {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const at = path.join(dir, name);
      if (fs.statSync(at).isDirectory()) walk(at);
      else if (path.dirname(at) !== OUT) out.push(at);
    }
  };
  if (fs.existsSync(OUT)) walk(OUT);
  return out;
}

let code = 0;
if (!indexOnly) {
  const started = Date.now();
  const run = spawnSync(
    process.execPath,
    [
      require.resolve('@playwright/test/cli'),
      'test',
      '--config',
      'test-dapps/_tools/gallery/playwright.config.js',
      ...args,
    ],
    { cwd: ROOT, stdio: 'inherit' }
  );
  code = run.status ?? 1;
  if (full && code === 0) {
    // Every file of a full run is written anew: one that is older is no longer produced.
    const stale = generated().filter((file) => fs.statSync(file).mtimeMs < started - 1000);
    for (const file of stale) fs.rmSync(file);
    if (stale.length) console.log(`removed ${stale.length} files this run no longer produces`);
  }
}

if (code === 0) {
  try {
    const { summary, lines, notes } = build({ strict: true });
    for (const line of lines) console.log(line);
    for (const note of notes) console.log(`NOTE ${note}`);
    console.log(summary);
  } catch (err) {
    console.error(err.message);
    code = 1;
  }
} else {
  console.error('The run failed: the index was not rebuilt.');
}
process.exit(code);
