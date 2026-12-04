// The gallery's dApps: the same names, keys, versions, signing keys and icons
// on every run. A production dApp is served through the harness's content
// stub under an Ethereum name (its key is the bare name); a `dev:` one from
// the gallery's own port. Every manifest a state needs (an update, a rotated
// key, another key, no key, a missing or an invalid file) is made here from
// the dApp's own, so nothing on disk is edited.

'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const zlib = require('node:zlib');
const { signManifest } = require('../../../src/main/dapps/manifest-signature');

/** The port every `dev:` key of the gallery carries. */
const PORT = 8790;

const seed = (text) => crypto.createHash('sha256').update(`freedom-dapp-gallery:${text}`).digest();

// -- a CID that is well formed and the same on every run ---------------------

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += B32[(value << (5 - bits)) & 31];
  return out;
}
/** CIDv1, dag-pb, sha2-256 of `text`. The harness answers by address and never decodes it. */
const cidOf = (text) =>
  `b${base32(Buffer.concat([Buffer.from([0x01, 0x70, 0x12, 0x20]), crypto.createHash('sha256').update(`freedom-dapp-gallery:${text}`).digest()]))}`;

// -- an icon: one flat colour with a lighter disc, as a PNG ------------------

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}
function iconPng([r, g, b]) {
  const size = 64;
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) {
      const inDisc = (x - 31.5) ** 2 + (y - 31.5) ** 2 < 15 ** 2;
      const mix = (v) => (inDisc ? Math.round(v + (255 - v) * 0.72) : v);
      row.set([mix(r), mix(g), mix(b)], 1 + x * 3);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// -- the cast ----------------------------------------------------------------

const WHY = {
  safe: { store: { why: 'Keeps your drafts and settings, readable only by this dApp.' } },
  files: {
    own: { why: 'Saves the notes you export as files.' },
    read: { why: 'Opens files other dApps have shared.' },
  },
  swarm: {
    publish: { why: 'Publishes a notebook you choose to share.' },
    feeds: { why: 'Keeps one address for the latest version of a notebook.' },
    signing: { why: 'Signs the notebooks you publish.' },
    messaging: { why: 'Sends a notebook to a collaborator.' },
  },
  radicle: {
    node: { why: 'Keeps a copy of the notebooks you follow.' },
    signing: { why: 'Opens issues on a notebook’s repository as you.' },
  },
};
const caps = (...ids) => {
  const out = {};
  for (const id of ids) {
    const [provider, name] = id.split(':');
    (out[provider] ||= {})[name] = WHY[provider][name];
  }
  return out;
};
const ALL_NINE = [
  'safe:store',
  'files:own',
  'files:read',
  'swarm:publish',
  'swarm:feeds',
  'swarm:signing',
  'swarm:messaging',
  'radicle:node',
  'radicle:signing',
];

/**
 * `host` is the Ethereum name of a production dApp (its key), `dev` the label
 * of a development one (its key is `dev:<label>:<PORT>`). `signed: false`
 * leaves the manifest without a key. `icon: null` is a dApp whose manifest
 * names an icon the build does not have (its monogram is drawn).
 */
const CAST = {
  notes: {
    name: 'Field Notes',
    host: 'fieldnotes.eth',
    version: '1.4.0',
    description: 'A notebook that keeps what you write on your own device.',
    capabilities: caps(...ALL_NINE),
    icon: [0x2f, 0x6f, 0x5e],
    signed: true,
    homepage: 'https://fieldnotes.example',
    source: 'https://fieldnotes.example/source',
    author: { name: 'Field Notes Collective', url: 'https://fieldnotes.example/about' },
  },
  tides: {
    name: 'Tide Tables',
    host: 'tidetables.eth',
    version: '0.9.2',
    description: 'Tide times for the harbours you save.',
    capabilities: caps('files:own', 'files:read'),
    icon: [0x2b, 0x5d, 0x8a],
    signed: false,
  },
  press: {
    name: 'Small Press',
    host: 'smallpress.eth',
    version: '2.1.0',
    description: 'Lay out a zine and publish it to Swarm.',
    capabilities: caps('files:own', 'swarm:publish', 'swarm:feeds'),
    icon: [0x8a, 0x3b, 0x4f],
    signed: true,
  },
  seeds: {
    name: 'Seed Swap',
    host: 'seedswap.eth',
    version: '1.0.3',
    description: 'A ledger of the seeds a garden club trades.',
    capabilities: caps('safe:store', 'radicle:node', 'radicle:signing'),
    icon: null,
    signed: true,
  },
  reader: {
    name: 'Reading Room',
    host: 'readingroom.eth',
    version: '3.2.1',
    description: 'Reads the files your other dApps share.',
    capabilities: caps('files:read'),
    icon: [0x6a, 0x4c, 0x93],
    signed: true,
  },
  weather: {
    name: 'Weather Log',
    host: 'weatherlog.eth',
    version: '0.4.0',
    description: 'A daily record of the weather where you are.',
    capabilities: caps('safe:store', 'files:own'),
    icon: [0x3d, 0x7d, 0x8f],
    signed: true,
  },
  chorus: {
    name: 'Chorus',
    host: 'chorus.eth',
    version: '1.1.0',
    description: 'Rehearsal notes for a choir.',
    capabilities: caps('files:own', 'swarm:messaging'),
    icon: [0x9a, 0x6a, 0x1f],
    signed: true,
  },
  atlas: {
    name: 'Atlas of Small Places',
    host: 'atlas-of-small-places.eth',
    version: '5.0.0',
    description: 'Maps drawn by the people who live there.',
    capabilities: caps('files:own', 'files:read', 'swarm:publish'),
    icon: [0x4f, 0x5b, 0x66],
    signed: true,
  },
  kiln: {
    name: 'Kiln',
    host: 'kiln.eth',
    version: '0.2.0',
    description: 'Firing schedules for a shared kiln.',
    capabilities: caps('safe:store'),
    icon: [0x9c, 0x4a, 0x2a],
    signed: false,
  },
  sketch: {
    name: 'Sketchbook',
    dev: 'sketch',
    version: '0.1.0',
    description: 'A dApp in development on this computer.',
    capabilities: caps('safe:store', 'files:own', 'swarm:publish', 'radicle:node'),
    icon: [0x55, 0x55, 0x8c],
    signed: false,
  },
  loom: {
    name: 'Loom',
    dev: 'loom',
    version: '0.3.0',
    description: 'Another dApp in development on this computer.',
    capabilities: caps('files:own'),
    icon: [0x7a, 0x55, 0x3c],
    signed: true,
  },
};

const keyOf = (id) => (CAST[id].dev ? `dev:${CAST[id].dev}:${PORT}` : CAST[id].host);
const urlOf = (id) =>
  CAST[id].dev ? `http://${CAST[id].dev}.localhost:${PORT}/` : `ipfs://${CAST[id].host}/`;
const signingSeed = (id, which = 'first') => seed(`${id}:${which} key`);

/** The dApp's own manifest, before signing. */
function bareManifest(id) {
  const d = CAST[id];
  return {
    schema: 'freedom-manifest/2',
    name: d.name,
    description: d.description,
    icon: './icon.png',
    version: d.version,
    capabilities: d.capabilities,
    ...(d.homepage ? { homepage: d.homepage } : {}),
    ...(d.source ? { source: d.source } : {}),
    ...(d.author ? { author: d.author } : {}),
  };
}

/**
 * What `/freedom-manifest.json` answers for a build: `{ status, body }`.
 *   patch     fields laid over the dApp's own manifest
 *   key       'first' (the dApp's own), 'second', 'third', or null for unsigned;
 *             by default the dApp's own key when it is signed
 *   from      the key that endorses `key` (a rotation), by its name
 *   raw       the body as given: a manifest that is not valid, or not JSON
 *   status    404 for a build with no manifest
 */
function manifestFile(id, { patch = {}, key, from = null, raw = null, status = 200 } = {}) {
  if (status !== 200) return { status, body: 'not found' };
  if (raw !== null) return { status, body: typeof raw === 'string' ? raw : JSON.stringify(raw) };
  const manifest = { ...bareManifest(id), ...patch };
  const which = key === undefined ? (CAST[id].signed ? 'first' : null) : key;
  const body = which
    ? signManifest(manifest, signingSeed(id, which), from ? signingSeed(id, from) : undefined)
    : manifest;
  return { status, body: JSON.stringify(body) };
}

const pageOf = (id) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${CAST[id].name}</title>` +
  `${CAST[id].icon ? '<link rel="icon" href="./icon.png">' : ''}</head>` +
  `<body style="font: 15px system-ui; margin: 40px; color: #444"><h1>${CAST[id].name}</h1>` +
  `<p>${CAST[id].description}</p></body></html>`;

/** The build of a dApp being served: its manifest options, and the name of the build (its root). */
class Builds {
  constructor() {
    this.current = {};
  }
  set(id, build = 'base', options = {}) {
    this.current[id] = { build, options };
  }
  of(id) {
    return this.current[id] || { build: 'base', options: {} };
  }
  /** The root reference a production build is served under. */
  rootOf(id) {
    return cidOf(`${id}:${this.of(id).build}`);
  }
}

/**
 * Serves a production dApp through the harness's content stub, under its
 * name. `build` names the build (another name is another root, which is what
 * raises an update notice, SPEC §5.2).
 */
async function serveProduction(harness, builds, id, build = 'base', options = {}) {
  const d = CAST[id];
  if (!d.host) throw new Error(`${id} is not a production dApp`);
  builds.set(id, build, options);
  const root = builds.rootOf(id);
  const base = urlOf(id);
  const headers = { 'X-Ipfs-Roots': root, 'X-Ipfs-Path': `/ipfs/${root}/` };
  await harness.setEnsFixture(d.host, {
    type: 'ok',
    protocol: 'ipfs',
    decoded: root,
    uri: `ipfs://${root}`,
    trust: {
      level: 'verified',
      method: 'colibri',
      block: { number: 21000000 },
      queried: ['colibri'],
      agreed: ['colibri'],
    },
  });
  const html = { body: pageOf(id), contentType: 'text/html; charset=utf-8', headers };
  await harness.setContentFixture(base, html);
  await harness.setContentFixture(`${base}index.html`, html);
  const file = manifestFile(id, options);
  await harness.setContentFixture(`${base}freedom-manifest.json`, {
    status: file.status,
    body: file.body,
    contentType: file.status === 200 ? 'application/json; charset=utf-8' : 'text/plain',
    headers,
  });
  if (d.icon)
    await harness.setContentFixture(`${base}icon.png`, {
      bodyBase64: iconPng(d.icon).toString('base64'),
      contentType: 'image/png',
      headers,
    });
  return base;
}

/** The gallery's own port, for the `dev:` dApps: `<label>.localhost:PORT`. */
function startDevServer(builds) {
  const byLabel = Object.fromEntries(
    Object.entries(CAST)
      .filter(([, d]) => d.dev)
      .map(([id, d]) => [d.dev, id])
  );
  const server = http.createServer((req, res) => {
    const label = String(req.headers.host || '')
      .split(':')[0]
      .toLowerCase()
      .replace(/\.localhost$/, '');
    const id = byLabel[label];
    const send = (status, body, type) => {
      res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
    };
    if (!id) return send(404, 'not a gallery dApp', 'text/plain');
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/' || pathname === '/index.html')
      return send(200, pageOf(id), 'text/html; charset=utf-8');
    if (pathname === '/freedom-manifest.json') {
      const file = manifestFile(id, builds.of(id).options);
      return send(file.status, file.body, file.status === 200 ? 'application/json' : 'text/plain');
    }
    if (pathname === '/icon.png' && CAST[id].icon)
      return send(200, iconPng(CAST[id].icon), 'image/png');
    return send(404, 'not found', 'text/plain');
  });
  return new Promise((resolve, reject) => {
    server.once('error', (err) =>
      reject(
        err.code === 'EADDRINUSE'
          ? new Error(`port ${PORT} is in use: the gallery's dev: keys carry it, so it cannot move`)
          : err
      )
    );
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

module.exports = {
  PORT,
  CAST,
  ALL_NINE,
  caps,
  keyOf,
  urlOf,
  cidOf,
  iconPng,
  bareManifest,
  manifestFile,
  Builds,
  serveProduction,
  startDevServer,
};
