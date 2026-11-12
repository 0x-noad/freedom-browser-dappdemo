/**
 * Magic-byte recogniser for the Files provider (providers/files.md §8.4).
 *
 * For types the host recognises (images, audio, video, PDF, archives,
 * fonts) a declared `type` that contradicts the bytes is `type_mismatch`;
 * text and unrecognised types are stored as declared. The same recogniser
 * serves both roots, which is what makes a `types` scope on shared reads
 * safe against relabelling.
 */

const MIME_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

function startsWith(b, hex, offset = 0) {
  const sig = Buffer.from(hex, 'hex');
  if (b.length < offset + sig.length) return false;
  return b.subarray(offset, offset + sig.length).equals(sig);
}
function ascii(b, text, offset = 0) {
  if (b.length < offset + text.length) return false;
  return b.subarray(offset, offset + text.length).toString('latin1') === text;
}
// Signatures that are ordinary text (`BM`, `MZ`, `true`) only count when the
// header behind them has the NUL bytes a real BMP, DOS/PE or TrueType header
// always carries in its first 16 bytes; a text or JSON document never does.
function binaryHeader(b) {
  return b.subarray(0, 16).includes(0);
}

/**
 * Returns the recognised MIME type of `bytes`, or null when the bytes carry
 * no signature this host knows (text, JSON, unknown binary).
 */
function sniff(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (b.length === 0) return null;
  // Images
  if (startsWith(b, '89504e470d0a1a0a')) return 'image/png';
  if (startsWith(b, 'ffd8ff')) return 'image/jpeg';
  if (ascii(b, 'GIF87a') || ascii(b, 'GIF89a')) return 'image/gif';
  if (ascii(b, 'RIFF') && ascii(b, 'WEBP', 8)) return 'image/webp';
  if (startsWith(b, '424d') && binaryHeader(b)) return 'image/bmp';
  if (startsWith(b, '49492a00') || startsWith(b, '4d4d002a')) return 'image/tiff';
  if (startsWith(b, '00000100')) return 'image/x-icon';
  if (b.length >= 12 && ascii(b, 'ftyp', 4)) {
    const brand = b.subarray(8, 12).toString('latin1');
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'heif')
      return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand === 'M4A ') return 'audio/mp4';
    return 'video/mp4';
  }
  // Audio
  if (ascii(b, 'ID3') || startsWith(b, 'fffb') || startsWith(b, 'fff3') || startsWith(b, 'fff2'))
    return 'audio/mpeg';
  if (ascii(b, 'fLaC')) return 'audio/flac';
  if (ascii(b, 'OggS')) return 'audio/ogg';
  if (ascii(b, 'RIFF') && ascii(b, 'WAVE', 8)) return 'audio/wav';
  if (ascii(b, 'RIFF') && ascii(b, 'AVI ', 8)) return 'video/x-msvideo';
  if (startsWith(b, '4d546864')) return 'audio/midi';
  // Video
  if (startsWith(b, '1a45dfa3')) return 'video/webm';
  if (startsWith(b, '464c5601')) return 'video/x-flv';
  // Documents and archives
  if (ascii(b, '%PDF-')) return 'application/pdf';
  if (startsWith(b, '504b0304') || startsWith(b, '504b0506') || startsWith(b, '504b0708'))
    return 'application/zip';
  if (startsWith(b, '1f8b')) return 'application/gzip';
  if (startsWith(b, '425a68')) return 'application/x-bzip2';
  if (startsWith(b, 'fd377a585a00')) return 'application/x-xz';
  if (startsWith(b, '28b52ffd')) return 'application/zstd';
  if (startsWith(b, '526172211a0700')) return 'application/vnd.rar';
  if (startsWith(b, '377abcaf271c')) return 'application/x-7z-compressed';
  if (ascii(b, 'ustar', 257)) return 'application/x-tar';
  // Fonts
  if (ascii(b, 'wOFF')) return 'font/woff';
  if (ascii(b, 'wOF2')) return 'font/woff2';
  if (startsWith(b, '00010000') || (ascii(b, 'true') && binaryHeader(b))) return 'font/ttf';
  if (ascii(b, 'OTTO')) return 'font/otf';
  // Executables (recognised so they cannot masquerade as something else)
  if (startsWith(b, '7f454c46')) return 'application/x-elf';
  if (startsWith(b, '4d5a') && binaryHeader(b)) return 'application/x-msdownload';
  if (startsWith(b, '00asm'.replace('asm', '61736d'))) return 'application/wasm';
  if (startsWith(b, 'cafebabe') || startsWith(b, 'feedface') || startsWith(b, 'feedfacf'))
    return 'application/x-mach-binary';
  return null;
}

// Types the recogniser can see; a declaration in one of these families that
// does not match the sniffed type is a mismatch.
const RECOGNISED_PREFIXES = ['image/', 'audio/', 'video/', 'font/'];
const RECOGNISED_EXACT = new Set([
  'application/pdf',
  'application/zip',
  'application/gzip',
  'application/x-bzip2',
  'application/x-xz',
  'application/zstd',
  'application/vnd.rar',
  'application/x-7z-compressed',
  'application/x-tar',
  'application/x-elf',
  'application/x-msdownload',
  'application/wasm',
  'application/x-mach-binary',
]);

// Aliases accepted as equal to a sniffed type.
const ALIASES = {
  'image/jpg': 'image/jpeg',
  'image/x-png': 'image/png',
  'audio/mp3': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/x-flac': 'audio/flac',
  'application/x-zip-compressed': 'application/zip',
  'application/x-gzip': 'application/gzip',
  'font/sfnt': 'font/ttf',
  'application/font-woff': 'font/woff',
  'application/x-font-ttf': 'font/ttf',
  'application/x-font-otf': 'font/otf',
  'video/x-matroska': 'video/webm',
  'audio/webm': 'video/webm',
  'video/ogg': 'audio/ogg',
  'audio/x-m4a': 'audio/mp4',
  'image/vnd.microsoft.icon': 'image/x-icon',
};

function isMimeType(type) {
  return typeof type === 'string' && type.length <= 127 && MIME_RE.test(type);
}

function isRecognisedDeclaration(type) {
  const t = type.toLowerCase();
  return RECOGNISED_PREFIXES.some((p) => t.startsWith(p)) || RECOGNISED_EXACT.has(t);
}

/**
 * Checks a declared type against the bytes. Returns `{ ok: true, type }`
 * with the type to store (the declaration, lowercased), or
 * `{ ok: false, reason: 'invalid_type' | 'type_mismatch', sniffed }`.
 */
function checkDeclaredType(type, bytes) {
  if (!isMimeType(type)) return { ok: false, reason: 'invalid_type' };
  const declared = type.toLowerCase();
  const sniffed = sniff(bytes);
  const canon = ALIASES[declared] || declared;
  if (sniffed) {
    // Recognisable bytes: the declaration must agree with them, whatever
    // family it claims (a PNG labelled text/plain is a relabelling).
    if (canon !== sniffed) return { ok: false, reason: 'type_mismatch', sniffed };
    return { ok: true, type: declared };
  }
  // Bytes carry no known signature: a declaration in a recognised family is
  // a mismatch (a "PNG" with no PNG header), anything else is stored as said.
  if (isRecognisedDeclaration(declared)) {
    // SVG is text and has no magic bytes; allow it under image/svg+xml.
    if (canon === 'image/svg+xml') return { ok: true, type: declared };
    return { ok: false, reason: 'type_mismatch', sniffed: null };
  }
  return { ok: true, type: declared };
}

/** True when `type` matches a MIME pattern (`image/*` or exact). */
function matchesPattern(type, pattern) {
  const t = String(type).toLowerCase();
  const p = String(pattern).toLowerCase();
  if (p.endsWith('/*')) return t.startsWith(p.slice(0, -1));
  return t === p;
}

function matchesAnyPattern(type, patterns) {
  if (!patterns || patterns.length === 0) return true;
  return patterns.some((p) => matchesPattern(type, p));
}

module.exports = { sniff, checkDeclaredType, isMimeType, matchesPattern, matchesAnyPattern };
