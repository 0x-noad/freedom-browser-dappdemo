/**
 * Standing info notes of the dApps surfaces (the blue boxes that stay on a
 * sheet or in the pane, not the ones an (i) opens). Each carries a small X;
 * a dismissed note stays hidden everywhere, remembered per profile by main
 * (src/main/dapps/ui-store.js), and **Dismissed messages → Restore** in the
 * pane's Settings brings them all back.
 *
 * A note has a stable id (`[a-z0-9][a-z0-9.:-]*`): the id names the message,
 * not the place, so the same sentence dismissed on one sheet is gone from
 * the others.
 */

const api = () => window.dapps;

let dismissed = new Set();
const listeners = new Set();

function tell() {
  for (const fn of listeners) {
    try {
      fn(dismissed);
    } catch {
      /* a listener's own failure is not the notes' */
    }
  }
}

/** The ids dismissed so far, as last read from main. */
export function isNoteDismissed(id) {
  return dismissed.has(id);
}

/** Adopts the list main sent (a summary carries it); returns true when it changed. */
export function setDismissedNotes(ids) {
  const next = new Set(Array.isArray(ids) ? ids : []);
  const same = next.size === dismissed.size && [...next].every((id) => dismissed.has(id));
  if (same) return false;
  dismissed = next;
  for (const node of document.querySelectorAll('[data-note-id]'))
    node.hidden = dismissed.has(node.dataset.noteId);
  tell();
  return true;
}

/** Reads the list from main; safe to call before the bridge is there. */
export async function refreshDismissedNotes() {
  if (!api()?.dismissedNotes) return;
  try {
    setDismissedNotes(await api().dismissedNotes());
  } catch {
    /* the list as it stood */
  }
}

/** Dismisses the note `id` everywhere and remembers it. */
export async function dismissNote(id) {
  setDismissedNotes([...dismissed, id]);
  if (!api()?.dismissNote) return;
  try {
    setDismissedNotes(await api().dismissNote(id));
  } catch {
    /* hidden for this window all the same */
  }
}

/** Brings every dismissed note back. */
export async function restoreNotes() {
  setDismissedNotes([]);
  if (!api()?.restoreNotes) return;
  try {
    setDismissedNotes(await api().restoreNotes());
  } catch {
    /* shown for this window all the same */
  }
}

/** Calls `fn(dismissedSet)` whenever the list changes; returns the unsubscribe. */
export function onDismissedNotesChanged(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const X_PATH = 'M18 6 6 18M6 6l12 12';

/**
 * A standing note: the blue info box with its text (a string, or nodes) and
 * the dismiss X. Hidden from the start when the user dismissed `id` before.
 */
export function standingNote(id, content) {
  const note = document.createElement('p');
  note.className = 'dapps-note dismissible';
  note.dataset.noteId = id;
  note.dataset.test = `dapps-note-${id}`;
  if (typeof content === 'string') note.textContent = content;
  else note.append(...[].concat(content));
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'dapps-note-dismiss';
  x.dataset.test = 'dapps-note-dismiss';
  x.setAttribute('aria-label', 'Dismiss this message');
  x.title = 'Dismiss';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', X_PATH);
  svg.appendChild(path);
  x.appendChild(svg);
  x.addEventListener('click', () => dismissNote(id));
  note.appendChild(x);
  note.hidden = dismissed.has(id);
  return note;
}
