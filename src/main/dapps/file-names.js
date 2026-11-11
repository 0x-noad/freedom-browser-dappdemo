/**
 * File name rules for both Files roots (providers/files.md §8.3): flat,
 * 1–255 bytes of UTF-8 in NFC, no `/`, `\`, NUL or other control
 * character, not `.` or `..`. Names are exact and case-sensitive.
 */

// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function isValidFileName(name) {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (name === '.' || name === '..') return false;
  if (name.includes('/') || name.includes('\\')) return false;
  if (CONTROL_RE.test(name)) return false;
  if (name.normalize('NFC') !== name) return false;
  if (Buffer.byteLength(name, 'utf8') > 255) return false;
  return true;
}

module.exports = { isValidFileName };
