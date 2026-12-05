/**
 * File name rules for both Files roots (providers/files.md §8.3): flat,
 * 1–255 bytes of UTF-8 in NFC, no `/`, `\`, NUL or other control
 * character, not `.` or `..`. Names are exact and case-sensitive.
 *
 * Also refused, as this host's reading of "control character": the Unicode
 * controls that change how a name reads without being part of it — bidi
 * embeddings, overrides and isolates, zero-width space and no-break space
 * (U+FEFF), the line and paragraph separators — and a name that is nothing
 * but whitespace. Joiners (U+200C, U+200D) stay allowed: emoji sequences use them.
 */

// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;
const DECEPTIVE_RE = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2028\u2029\u2066-\u2069\ufeff]/;

function isValidFileName(name) {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (name === '.' || name === '..') return false;
  if (name.includes('/') || name.includes('\\')) return false;
  if (CONTROL_RE.test(name) || DECEPTIVE_RE.test(name)) return false;
  if (name.trim().length === 0) return false;
  if (name.normalize('NFC') !== name) return false;
  if (Buffer.byteLength(name, 'utf8') > 255) return false;
  return true;
}

/**
 * `name` made a name the pool takes (§3), for a file the host itself names
 * after something outside it: the last part of a path, without the characters
 * a name may not hold, composed, and cut to the length a name may have. ''
 * when nothing of it is left.
 */
function toValidFileName(name) {
  if (typeof name !== 'string') return '';
  const last = name.split(/[/\\]/).filter(Boolean).pop() || '';
  let out = last
    .normalize('NFC')
    .replace(new RegExp(CONTROL_RE.source, 'g'), '')
    .replace(new RegExp(DECEPTIVE_RE.source, 'g'), '')
    .trim();
  // Cut by whole characters: a part of a composed text is composed.
  while (Buffer.byteLength(out, 'utf8') > 255) out = [...out].slice(0, -1).join('').trim();
  return isValidFileName(out) ? out : '';
}

module.exports = { isValidFileName, toValidFileName };
