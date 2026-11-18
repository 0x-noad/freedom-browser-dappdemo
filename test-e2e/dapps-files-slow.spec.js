// The Files fixture's slow checks (test-dapps/files, "Run slow checks") under
// the harness: a 48 MiB write and byte-for-byte read-back that runs on the
// worker thread, the 65 MB file_too_large refusal, and 1 001 files hitting
// too_many_files. The per-key budgets (SPEC.md §7.12) are emptied from the
// main process throughout, so the run takes seconds instead of pacing itself
// against the minute, and the main process's responsiveness is sampled while
// the 48 MiB file is sealed and opened.

const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const { allowRealHttp, evalInGuest, addDapp, resetBudgets, READ_ROWS } = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

test('slow checks: 48 MiB round-trip off the main thread, file_too_large, too_many_files', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(240_000);
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  await addDapp(electronApp, window, url, [{ id: 'files:private' }]);

  await resetBudgets(electronApp);
  await evalInGuest(window, url, 'document.querySelector("#slow").click(); "clicked"');

  // While the checks run: keep the budgets empty and sample how long the main
  // process takes to answer a trivial call (the 48 MiB seal and open must not
  // hold it).
  const latencies = [];
  let rows = [];
  const done = () => rows.some((r) => r.name.startsWith('1 001 private files'));
  while (!done()) {
    const t0 = Date.now();
    await electronApp.evaluate(() => 1);
    latencies.push(Date.now() - t0);
    await resetBudgets(electronApp);
    rows = (await evalInGuest(window, url, READ_ROWS)) || [];
    await window.waitForTimeout(250);
  }
  testInfo.annotations.push({ type: 'rows', description: JSON.stringify(rows) });
  testInfo.annotations.push({ type: 'main-latency-ms', description: JSON.stringify(latencies) });
  for (const r of rows)
    console.log(`[dapps-files-slow] ${r.result.padEnd(4)} ${r.name} — ${r.detail}`);

  expect(rows.map((r) => [r.name.split(' ').slice(0, 3).join(' '), r.result])).toEqual([
    ['the call budget', 'pass'],
    ['a 48 MiB', 'pass'],
    ['a 65 MB', 'pass'],
    ['1 001 private', 'pass'],
  ]);
  // Timings of the 48 MiB write and read, from the fixture's detail text.
  const big = rows.find((r) => r.name.startsWith('a 48 MiB'));
  expect(big.detail).toMatch(/^write \d+ ms, read \d+ ms, cid=bafy/);
  // The main process answered throughout: no sample took anywhere near the
  // seconds the hash and cipher of 48 MiB need.
  const worst = Math.max(...latencies);
  console.log(
    `[dapps-files-slow] main-process latency: ${latencies.length} samples, worst ${worst} ms`
  );
  expect(worst).toBeLessThan(1500);
});
