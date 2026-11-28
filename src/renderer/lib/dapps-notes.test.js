'use strict';

// Standing notes of the dApps surfaces: dismissed with their X, remembered by
// main per profile, brought back by Restore (src/main/dapps/ui-store.js).

function fakeElement(tag) {
  return {
    tag,
    dataset: {},
    children: [],
    attrs: {},
    listeners: {},
    hidden: false,
    className: '',
    textContent: '',
    setAttribute(k, v) {
      this.attrs[k] = v;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
  };
}

describe('dismissible standing notes', () => {
  let notes;
  let stored;
  let onPage;

  beforeEach(async () => {
    jest.resetModules();
    stored = [];
    onPage = [];
    global.document = {
      createElement: (tag) => fakeElement(tag),
      createElementNS: (_ns, tag) => fakeElement(tag),
      querySelectorAll: () => onPage,
    };
    global.window = {
      dapps: {
        dismissedNotes: jest.fn(async () => [...stored]),
        dismissNote: jest.fn(async (id) => {
          if (!stored.includes(id)) stored.push(id);
          return [...stored];
        }),
        restoreNotes: jest.fn(async () => {
          stored = [];
          return [];
        }),
      },
    };
    notes = await import('./dapps-notes.js');
  });

  afterEach(() => {
    delete global.document;
    delete global.window;
  });

  test('a note carries its id, its text and a dismiss X with a name', () => {
    const note = notes.standingNote(
      'permissions-settings',
      'You can update permissions at any time.'
    );
    expect(note.className).toBe('dapps-note dismissible');
    expect(note.dataset.noteId).toBe('permissions-settings');
    expect(note.textContent).toBe('You can update permissions at any time.');
    expect(note.hidden).toBe(false);
    const x = note.children[note.children.length - 1];
    expect(x.tag).toBe('button');
    expect(x.attrs['aria-label']).toBe('Dismiss this message');
  });

  test('the X hides the note everywhere and main remembers it; Restore brings it back', async () => {
    const note = notes.standingNote('permissions-settings', 'text');
    const twin = notes.standingNote('permissions-settings', 'text');
    const other = notes.standingNote('log-entries-stay', 'text');
    onPage.push(note, twin, other);
    const seen = [];
    notes.onDismissedNotesChanged((set) => seen.push([...set]));

    await note.children[note.children.length - 1].listeners.click();
    expect(window.dapps.dismissNote).toHaveBeenCalledWith('permissions-settings');
    expect(note.hidden).toBe(true);
    expect(twin.hidden).toBe(true);
    expect(other.hidden).toBe(false);
    expect(notes.isNoteDismissed('permissions-settings')).toBe(true);
    expect(seen).toEqual([['permissions-settings']]);
    // A note made after the dismissal starts hidden.
    expect(notes.standingNote('permissions-settings', 'text').hidden).toBe(true);

    await notes.restoreNotes();
    expect(window.dapps.restoreNotes).toHaveBeenCalled();
    expect(note.hidden).toBe(false);
    expect(twin.hidden).toBe(false);
    expect(notes.isNoteDismissed('permissions-settings')).toBe(false);
  });

  test('the list main sends (with the pane summary) is adopted', async () => {
    const note = notes.standingNote('log-entries-stay', 'text');
    onPage.push(note);
    expect(notes.setDismissedNotes(['log-entries-stay'])).toBe(true);
    expect(note.hidden).toBe(true);
    expect(notes.setDismissedNotes(['log-entries-stay'])).toBe(false);
    stored = [];
    await notes.refreshDismissedNotes();
    expect(note.hidden).toBe(false);
  });
});
