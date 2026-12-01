/**
 * A file on the system clipboard, as a file: what a file manager pastes, not
 * the file's text or its path as text. The clipboard holds a reference to
 * the file, so the file has to stay where it is for as long as it is there
 * (plain-copies.js keeps it).
 *
 * Each platform names a copied file in its own format:
 *
 *   - macOS: the file's URL as `public.file-url`. The pasteboard derives the
 *     older `NSFilenamesPboardType` list and the `furl` flavour from it, so
 *     Finder and anything reading file URLs find the file.
 *   - Windows: the path as `FileNameW` (UTF-16, NUL-terminated), the shell's
 *     own name for a single copied file.
 *   - Linux: `text/uri-list` and GNOME's `x-special/gnome-copied-files`
 *     (`copy`, then the URL), which between them the file managers read.
 *
 * The formats that are not web clipboard types are written raw, through
 * Electron's `electron application/osclipboard` entries; everything of one
 * copy is committed in one write.
 */

const { pathToFileURL } = require('url');
const log = require('electron-log');

const raw = (format) => `electron application/osclipboard;format="${format}"`;

/** The clipboard entries that name `filePath` as a copied file on `platform`, or null where there is no way. */
function clipboardFormats(filePath, platform = process.platform) {
  if (platform === 'win32') {
    return { [raw('FileNameW')]: Buffer.from(`${filePath}\0`, 'utf16le') };
  }
  if (platform !== 'darwin' && platform !== 'linux') return null;
  const url = pathToFileURL(filePath).href;
  if (platform === 'darwin') return { [raw('public.file-url')]: url };
  return {
    'text/uri-list': `${url}\r\n`,
    [raw('x-special/gnome-copied-files')]: `copy\n${url}`,
  };
}

/**
 * Puts `filePath` on the clipboard as a file. Resolves true once it is
 * there, false where the platform has no way or the write failed; it never
 * falls back to text.
 */
async function writeFileToClipboard(filePath, { platform = process.platform } = {}) {
  const { clipboard, ClipboardItem } = require('electron');
  const formats = clipboardFormats(filePath, platform);
  if (!formats || typeof clipboard?.write !== 'function' || typeof ClipboardItem !== 'function')
    return false;
  try {
    const entries = {};
    for (const [type, data] of Object.entries(formats)) entries[type] = new Blob([data]);
    await clipboard.write([new ClipboardItem(entries)]);
    return true;
  } catch (err) {
    log.warn('[dapps] a file could not be put on the clipboard:', err?.message || err);
    return false;
  }
}

module.exports = { writeFileToClipboard, clipboardFormats };
