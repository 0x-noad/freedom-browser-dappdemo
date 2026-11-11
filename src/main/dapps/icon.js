/**
 * Manifest icons (SPEC.md §4.4): PNG, JPEG or WebP, at most 16 KiB, 8–512
 * px a side, declared type matching the magic bytes. Re-encoded in the main
 * process (EXIF, ICC and animation stripped), downscaled to at most
 * 128 × 128 without upscaling, stored as a PNG data URL with the record.
 * Anything else yields null and the UI shows a monogram.
 */

const { nativeImage } = require('electron');
const { sniff } = require('./mime-sniff');

const MAX_BYTES = 16 * 1024;
const MIN_SIDE = 8;
const MAX_SIDE = 512;
const TARGET = 128;
const ACCEPTED = new Set(['image/png', 'image/jpeg', 'image/webp']);

/**
 * @param {Buffer|Uint8Array} bytes
 * @param {string} [declaredType] from Content-Type or the data: URI
 * @returns {string|null} a `data:image/png;base64,…` URL or null
 */
function processIcon(bytes, declaredType) {
  try {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (buf.length === 0 || buf.length > MAX_BYTES) return null;
    const sniffed = sniff(buf);
    if (!sniffed || !ACCEPTED.has(sniffed)) return null;
    if (declaredType) {
      const declared = String(declaredType).split(';')[0].trim().toLowerCase();
      const canon = declared === 'image/jpg' ? 'image/jpeg' : declared;
      if (canon !== sniffed) return null;
    }
    let image = nativeImage.createFromBuffer(buf);
    if (!image || image.isEmpty()) return null;
    const { width, height } = image.getSize();
    if (width < MIN_SIDE || height < MIN_SIDE || width > MAX_SIDE || height > MAX_SIDE) return null;
    if (width > TARGET || height > TARGET) {
      const scale = TARGET / Math.max(width, height);
      image = image.resize({
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        quality: 'best',
      });
    }
    const png = image.toPNG();
    if (!png || png.length === 0) return null;
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch (err) {
    console.warn('[dapps] icon re-encode failed:', err?.message || err);
    return null;
  }
}

/** Decodes a `data:image/...;base64,` URI into { bytes, type } or null. */
function decodeDataUri(uri) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(uri || '');
  if (!m) return null;
  try {
    return { bytes: Buffer.from(m[2], 'base64'), type: m[1] };
  } catch {
    return null;
  }
}

module.exports = { processIcon, decodeDataUri, MAX_BYTES };
