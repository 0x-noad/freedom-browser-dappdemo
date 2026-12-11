#!/usr/bin/env node
// Static server for the dapp conformance fixtures under test-dapps/.
//
// Each fixture is one folder, served as its own origin so its
// /freedom-manifest.json sits at the root: http://<folder>.localhost:<port>/
// maps to test-dapps/<folder>/. With Freedom's developer setting on, that
// origin is the dapp `dev:<folder>:<port>` (SPEC.md §3.6).
//
//   node test-dapps/serve.js [port]      (default 8768)
//
// Chromium resolves *.localhost to the loopback address by itself, so no
// hosts entry is needed. Bare http://localhost:<port>/ lists the fixtures,
// each link opening in a new tab. Files under test-dapps/_common/ are served
// to every fixture origin as /_common/<file> (the sample-file seeder).
// The pages of the fixtures that are the specification's examples, byte for
// byte (SEEDED), get the seeder's button from here: their index.html is sent
// with /_common/seed.js and /_common/seed-button.js added before </body>.
//
// The manual guide (_tools/guide.js) passes two hooks: `manifestFor(label)`
// answers a fixture's /freedom-manifest.json in place of the file
// ({ status, body }, or null for the file), and `control(req, res, pathname)`
// answers /_ctl/ requests on the guide's own origin, and on the origin of
// each other fixture `controlFor` names (the Surfaces dApp).

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;

// Fixtures copied from the specification's examples/ whose Seed sample files
// button is this repository's own (the spec's S35): _common/seed-button.js.
const SEEDED = new Set(['files', 'swarm']);
const SEED_SCRIPTS =
  '  <script src="/_common/seed.js"></script>\n  <script src="/_common/seed-button.js"></script>\n';

/** A copied page as served: the seeder's two scripts before its </body>. */
function withSeedButton(html) {
  const at = html.lastIndexOf('</body>');
  return at < 0 ? html + SEED_SCRIPTS : html.slice(0, at) + SEED_SCRIPTS + html.slice(at);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

function fixtures() {
  return fs
    .readdirSync(ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'))
    .map((d) => d.name)
    .sort();
}

function send(res, status, body, type) {
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function createServer(port, { manifestFor = null, control = null, controlFor = ['guide'] } = {}) {
  return http.createServer((req, res) => {
    const PORT = req.socket.localPort || port;
    const host = String(req.headers.host || '')
      .split(':')[0]
      .toLowerCase();
    const label = host.endsWith('.localhost') ? host.slice(0, -'.localhost'.length) : '';
    if (!label) {
      const list = fixtures()
        .map(
          (f) =>
            `<li><a href="http://${f}.localhost:${PORT}/" target="_blank" rel="noopener">${f}</a></li>`
        )
        .join('');
      send(
        res,
        200,
        `<!doctype html><title>test-dapps</title><h1>Fixtures</h1><p>Each link opens in a new tab.</p><ul>${list}</ul>`,
        TYPES['.html']
      );
      return;
    }
    const dir = path.join(ROOT, label);
    if (!fixtures().includes(label)) {
      send(res, 404, `no fixture "${label}"`);
      return;
    }
    let pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (control && controlFor.includes(label) && pathname.startsWith('/_ctl/')) {
      control(req, res, pathname.slice('/_ctl/'.length));
      return;
    }
    const override =
      manifestFor && pathname === '/freedom-manifest.json' ? manifestFor(label) : null;
    if (override) {
      send(res, override.status, override.body, TYPES['.json']);
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    // The baked Radicle repository's RID, for every fixture that names it.
    const ridFile = pathname === '/_common/fixture-rid.json';
    const common = pathname.startsWith('/_common/');
    const base = common ? path.join(ROOT, '_common') : dir;
    const file = ridFile
      ? path.join(base, '..', 'radicle', 'fixture-rid.json')
      : path.normalize(path.join(base, common ? pathname.slice('/_common'.length) : pathname));
    if (!ridFile && !file.startsWith(base + path.sep) && file !== base) {
      send(res, 403, 'forbidden');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        send(res, 404, 'not found');
        return;
      }
      if (!common && SEEDED.has(label) && pathname === '/index.html')
        data = withSeedButton(data.toString('utf8'));
      send(res, 200, data, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    });
  });
}

/** Starts the server; resolves with `{ server, port }`. Port 0 picks a free one. */
function start(port = 8768, hooks = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer(port, hooks);
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

module.exports = { start, createServer, fixtures, ROOT, SEEDED, withSeedButton };

if (require.main === module) {
  const PORT = Number(process.argv[2]) || 8768;
  start(PORT).then(({ port }) => {
    console.log(
      `test-dapps: http://localhost:${port}/  (${fixtures().join(', ') || 'no fixtures yet'})`
    );
  });
}
