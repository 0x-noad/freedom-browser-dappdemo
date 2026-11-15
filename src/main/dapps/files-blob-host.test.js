const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

jest.mock('electron-log', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
  verbose: jest.fn(),
  transports: { file: {}, console: {} },
}));

const log = require('electron-log');
const blobs = require('./files-blob-host');
const blob = require('./files-blob');
const { cidOf } = require('./cid');

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-blob-'));
  blobs.resetForTest();
  jest.clearAllMocks();
});
afterEach(() => {
  blobs.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

const key = crypto.createHash('sha256').update('k').digest();

test('seals on the worker and opens the same bytes under the same AAD', async () => {
  const bytes = crypto.randomBytes(300 * 1024);
  const file = path.join(dir, 'a', 'b.bin');
  const cid = await blobs.seal(key, bytes, 'private/x', file);
  expect(cid).toBe(cidOf(bytes));
  expect(cid.startsWith('bafybei')).toBe(true);
  const sealed = fs.readFileSync(file);
  expect(sealed.subarray(0, 4)).toEqual(blob.MAGIC);
  expect(sealed.includes(bytes.subarray(0, 64))).toBe(false);
  expect(Buffer.isBuffer(await blobs.open(key, 'private/x', file))).toBe(true);
  expect((await blobs.open(key, 'private/x', file)).equals(bytes)).toBe(true);
  // The AAD binds the blob to its path; the worker's errors keep their codes.
  await expect(blobs.open(key, 'private/y', file)).rejects.toThrow();
  await expect(blobs.open(key, 'private/x', path.join(dir, 'nope'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  expect(fs.readdirSync(path.join(dir, 'a'))).toEqual(['b.bin']);
  // The worker did the work: no main-thread fallback was logged.
  expect(log.warn).not.toHaveBeenCalled();
});

test('falls back to the main thread when the worker cannot start', async () => {
  blobs.resetForTest({ path: path.join(dir, 'missing-worker.js') });
  const bytes = Buffer.from('hello');
  const file = path.join(dir, 'f.bin');
  expect(await blobs.seal(key, bytes, 'aad', file)).toBe(cidOf(bytes));
  expect((await blobs.open(key, 'aad', file)).toString()).toBe('hello');
  expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('running on the main thread'));
});

test('a failed seal leaves no temp file behind', () => {
  const file = path.join(dir, 'g.bin');
  fs.mkdirSync(file); // a directory where the file should go: rename fails
  expect(() => blob.sealToFile(key, Buffer.from('x'), 'aad', file)).toThrow();
  expect(fs.readdirSync(dir)).toEqual(['g.bin']);
});
