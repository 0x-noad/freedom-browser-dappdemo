// The gallery's own Playwright run (`npm run dapps:gallery`): the state files
// of this folder against the test harness, one after another. Not part of
// `npm run test:e2e`, whose `harness` project reads test-e2e/ only.

const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './states',
  testMatch: /.*\.gallery\.js$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 180_000,
  expect: { timeout: 10_000 },
  use: { trace: 'off', screenshot: 'off', video: 'off' },
});
