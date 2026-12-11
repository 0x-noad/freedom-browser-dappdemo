// serve.js adds the seeder's button to the copied fixtures' pages as it
// serves them (the spec's S35): the files on disk stay the specification's.

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { start, SEEDED, withSeedButton } = require('./serve');

const get = (port, host, pathname) =>
  new Promise((resolve, reject) => {
    http
      .get(
        { host: '127.0.0.1', port, path: pathname, headers: { host: `${host}:${port}` } },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode, body }));
        }
      )
      .on('error', reject);
  });

describe('the Seed sample files button of the copied fixtures', () => {
  let server;
  let port;
  beforeAll(async () => ({ server, port } = await start(0)));
  afterAll(() => new Promise((r) => server.close(r)));

  test('is added to files and swarm before </body>, and the page on disk has none', async () => {
    expect([...SEEDED].sort()).toEqual(['files', 'swarm']);
    for (const label of SEEDED) {
      const onDisk = fs.readFileSync(path.join(__dirname, label, 'index.html'), 'utf8');
      expect(onDisk).not.toContain('seed');
      const { status, body } = await get(port, `${label}.localhost`, '/');
      expect(status).toBe(200);
      expect(body).toBe(withSeedButton(onDisk));
      expect(body.indexOf('/_common/seed-button.js')).toBeLessThan(body.lastIndexOf('</body>'));
      expect(body.indexOf('/_common/seed.js')).toBeLessThan(
        body.indexOf('/_common/seed-button.js')
      );
    }
  });

  test('is not added to another fixture’s page, nor to another file', async () => {
    const core = await get(port, 'core.localhost', '/');
    expect(core.body).toBe(fs.readFileSync(path.join(__dirname, 'core', 'index.html'), 'utf8'));
    const script = await get(port, 'files.localhost', '/app.js');
    expect(script.body).toBe(fs.readFileSync(path.join(__dirname, 'files', 'app.js'), 'utf8'));
    expect((await get(port, 'files.localhost', '/_common/seed-button.js')).status).toBe(200);
  });

  test('a page without </body> gets the scripts at its end', () => {
    expect(withSeedButton('<p>x')).toMatch(/^<p>x {2}<script src="\/_common\/seed\.js"><\/script>/);
  });
});
