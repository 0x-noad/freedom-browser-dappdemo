/**
 * `dapp-ui.json`: what the dApps surfaces remember per profile that is
 * neither a grant nor a browser setting. Today one thing: the standing info
 * notes the user dismissed (a note's small X), which **Dismissed messages →
 * Restore** in the pane's Settings brings back.
 *
 * Shape: { version: 1, dismissedNotes: [id, …] }
 */

const { createJsonStore } = require('./json-store');

const MAX_NOTES = 200;
const NOTE_ID = /^[a-z0-9][a-z0-9.:-]{0,63}$/;

const store = createJsonStore('dapp-ui.json', () => ({ version: 1, dismissedNotes: [] }));

function read() {
  const data = store.load();
  return Array.isArray(data.dismissedNotes)
    ? data.dismissedNotes.filter((id) => typeof id === 'string' && NOTE_ID.test(id))
    : [];
}

/** The ids of the notes the user dismissed, oldest first. */
function dismissedNotes() {
  return read();
}

/** Remembers that the note `id` was dismissed. Returns the list as it stands. */
function dismissNote(id) {
  if (typeof id !== 'string' || !NOTE_ID.test(id)) return read();
  const notes = read();
  if (notes.includes(id)) return notes;
  const next = [...notes, id].slice(-MAX_NOTES);
  try {
    store.update((data) => {
      data.dismissedNotes = next;
    });
  } catch {
    /* the profile cannot be written: the dismissal lasts the session */
  }
  return read();
}

/** Brings every dismissed note back. Returns the (empty) list. */
function restoreNotes() {
  if (!read().length) return [];
  try {
    store.update((data) => {
      data.dismissedNotes = [];
    });
  } catch {
    /* as above */
  }
  return read();
}

function _reset() {
  store.reset();
}

module.exports = { dismissedNotes, dismissNote, restoreNotes, _reset };
