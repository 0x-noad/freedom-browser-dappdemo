// The prompts a call raises in the pane (SPEC §6.2, §9.2, §10.10, §6.11;
// providers/files.md §8.8): one per entry of the registry's `prompts`, and the
// cases beside them; the unlock prompt; the create identity step.
//
// No prompt here is allowed: each is captured and rejected, so nothing is
// published, sent, seeded or signed.

'use strict';

const { test, expect } = require('../fixtures');

const text = (bytes) => `'x'.repeat(${bytes})`;
const hex = (seed, bytes = 32) =>
  Array.from({ length: bytes }, (_, i) =>
    ((seed * 31 + i * 7) % 256).toString(16).padStart(2, '0')
  ).join('');

const RID = 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5';
const RID_BY_HAND = 'rad:z4V1sjrXqjvFdnCUbxPFqd5p4DtH5';
const ISSUE = hex(3, 20);
const COMMENT = hex(5, 20);
const PATCH = hex(7, 20);
const REVISION = hex(9, 20);

const vault = (g, st, info) =>
  g.main((req, a) => req('src/main/dapps/identity-keys.js')._setForTests(a.st, a.info), {
    st,
    info,
  });

/** A click on the dApp's page, in its own input stream: the gesture the storage prompt needs. */
const clickGuest = (g, id) =>
  g.app.evaluate(({ webContents }, u) => {
    const guest = webContents.getAllWebContents().find((w) => w.getURL() === u);
    for (const type of ['mouseDown', 'mouseUp'])
      guest.sendInputEvent({ type, x: 30, y: 30, button: 'left', clickCount: 1 });
  }, g.url(id));

/**
 * Raises a prompt with a call, captures it and rejects it. `more(window)`
 * runs between the first capture and the rejection, for the captures of the
 * same prompt in another state.
 */
async function prompted(g, id, code, def, more = null) {
  await g.call(id, code);
  await g.prompt();
  await g.captureSheet(def);
  if (more) await more(g.window);
  await g.reject();
  await expect.poll(() => g.result(id), { timeout: 15_000 }).toBeTruthy();
  await g.tick(7);
}

const NOTES = 'Field Notes, added with all nine permissions, open in the tab.';

test('per-call prompts: Swarm', async ({ g }) => {
  test.setTimeout(300_000);
  await g.add('notes');
  await g.pane();
  const s = (state, title, call, extra = {}) => ({
    surface: 'prompt-per-call',
    state,
    title,
    reach: `${NOTES} The dApp calls ${call}.`,
    spec: ['SPEC §6.2', 'SPEC §10.10', 'providers/swarm.md §9'],
    rows: [108, 118, 119],
    ...extra,
  });
  const info = '[data-test="dapp-percall-facts"] .dapps-kv-row.action .dapps-info';
  const autoInfo = '[data-test="dapp-percall-auto-row"] .dapps-info';

  await prompted(
    g,
    'notes',
    `window.swarm.publishData({ data: ${text(48 * 1024)}, contentType: 'text/markdown', name: 'march.md' })`,
    s(
      'swarm-publish-file',
      'Confirm publish: a file with a name',
      'swarm.publishData with a name',
      { rows: [108, 118, 119, 146] }
    ),
    async (window) => {
      await window.locator(info).click();
      await g.captureSheet(
        s(
          'swarm-publish-file-info',
          'Confirm publish with the Action’s (i) open',
          'swarm.publishData with a name; click the (i) of the Action',
          {
            variantOf: 'swarm-publish-file',
          }
        )
      );
      await window.locator(info).click();
      await window.locator(autoInfo).click();
      await g.captureSheet(
        s(
          'swarm-publish-file-auto-info',
          'Confirm publish with the Auto-approve (i) open',
          'swarm.publishData with a name; click the (i) of Auto-approve',
          {
            variantOf: 'swarm-publish-file',
            rows: [99, 145],
          }
        )
      );
      await window.locator(autoInfo).click();
      await window.locator('[data-test="dapp-percall-auto"]').check({ force: true });
      await g.captureSheet(
        s(
          'swarm-publish-file-auto-on',
          'Confirm publish with Auto-approve switched on before Allow',
          'swarm.publishData with a name; switch Auto-approve on',
          {
            variantOf: 'swarm-publish-file',
            rows: [99, 145],
          }
        )
      );
    }
  );
  await prompted(
    g,
    'notes',
    `window.swarm.publishData({ data: ${text(1536)}, contentType: 'application/json' })`,
    s(
      'swarm-publish-data',
      'Confirm publish: data with no name',
      'swarm.publishData with no name',
      { rows: [108, 118, 119, 146] }
    )
  );
  await prompted(
    g,
    'notes',
    `window.swarm.publishData({ data: new Uint8Array(300) })`,
    s(
      'swarm-publish-data-no-type',
      'Confirm publish: data with no name and no type (“unknown”)',
      'swarm.publishData with neither a name nor a contentType',
      {
        variantOf: 'swarm-publish-data',
      }
    )
  );
  await prompted(
    g,
    'notes',
    `window.swarm.publishFiles({ files: ['index.html', 'style.css', 'notes/march.html', 'notes/april.html', 'img/cover.png'].map((path, i) => ({ path, bytes: new Uint8Array(900 * (i + 1)), contentType: 'text/html' })), indexDocument: 'index.html' })`,
    s(
      'swarm-publish-files',
      'Confirm publish: several files (the first three paths, then how many more)',
      'swarm.publishFiles with five files and an index document'
    )
  );
  await prompted(
    g,
    'notes',
    `window.swarm.publishChunk({ data: new Uint8Array(4096) })`,
    s('swarm-publish-chunk', 'Confirm publish: a chunk', 'swarm.publishChunk')
  );
  await prompted(
    g,
    'notes',
    `window.swarm.createFeed({ name: 'notebook' })`,
    s('swarm-feed-create', 'Confirm feed: create a Feed', 'swarm.createFeed')
  );
  await prompted(
    g,
    'notes',
    `window.swarm.updateFeed({ name: 'notebook', reference: '${hex(11)}' })`,
    s(
      'swarm-feed-update',
      'Confirm feed: update a Feed; the reference, a long identifier, cut short with a copy button',
      'swarm.updateFeed with a 64-character reference'
    )
  );
  await prompted(
    g,
    'notes',
    `window.swarm.writeFeedEntry({ name: 'notebook', index: 4, data: ${text(2300)} })`,
    s('swarm-feed-entry', 'Confirm feed: write a Feed entry', 'swarm.writeFeedEntry with an index')
  );
  await prompted(
    g,
    'notes',
    `window.swarm.writeSingleOwnerChunk({ identifier: '${hex(13)}', data: 'signed by Field Notes' })`,
    s('swarm-sign-chunk', 'Confirm signing: sign a chunk', 'swarm.writeSingleOwnerChunk')
  );
  await prompted(
    g,
    'notes',
    `window.swarm.getSigningIdentity()`,
    s(
      'swarm-signing-identity',
      'Confirm signing: read the signing identity (no facts)',
      'swarm.getSigningIdentity'
    )
  );
  await prompted(
    g,
    'notes',
    `window.swarm.sendPss({ topic: 'notebooks/shared', recipient: '02${hex(17)}', targets: ['1a2b', '3c4d'], data: ${text(640)} })`,
    s(
      'swarm-send-private',
      'Confirm message: send a private message',
      'swarm.sendPss with a topic, a recipient and two targets'
    )
  );
  await prompted(
    g,
    'notes',
    `window.swarm.sendGsoc({ topic: 'notebooks/announcements', data: 'A new notebook is out.' })`,
    s('swarm-broadcast', 'Confirm message: broadcast a message', 'swarm.sendGsoc')
  );

  // On a tab Freedom Agent holds: the line under the Action, and no Auto-approve.
  await g.custody('notes', true);
  await prompted(
    g,
    'notes',
    `window.swarm.publishData({ data: ${text(48 * 1024)}, contentType: 'text/markdown', name: 'march.md' })`,
    {
      ...s(
        'swarm-publish-file-agent',
        'Confirm publish on a tab Freedom Agent holds: “*with Freedom Agent in control”, no Auto-approve row',
        'swarm.publishData with a name while Freedom Agent holds the tab (set from the main process)'
      ),
      spec: ['SPEC §6.2', 'SPEC §9.2', 'SPEC §10.10'],
      rows: [118, 120],
    }
  );
  await g.custody('notes', false);
});

test('per-call prompts: Radicle', async ({ g }) => {
  test.setTimeout(300_000);
  const { window } = g;
  await g.add('notes');
  await g.pane();
  const r = (state, title, call, extra = {}) => ({
    surface: 'prompt-per-call',
    state,
    title,
    reach: `${NOTES} The dApp calls ${call}.`,
    spec: ['SPEC §6.2', 'SPEC §10.10', 'providers/radicle.md §9'],
    rows: [108, 118, 119],
    ...extra,
  });

  await prompted(
    g,
    'notes',
    `window.radicle.seed({ rid: '${RID}' })`,
    r('radicle-seed', 'Confirm seeding', 'radicle.seed')
  );
  // A repository seeded for this dApp: its unseed offers Auto-approve.
  await g.main(
    (req, a) => req('src/main/radicle/radicle-permissions.js').recordSeed(a.key, a.rid),
    {
      key: g.key('notes'),
      rid: RID,
    }
  );
  await prompted(
    g,
    'notes',
    `window.radicle.unseed({ rid: '${RID}' })`,
    r(
      'radicle-unseed',
      'Confirm unseeding a repository this dApp seeded',
      'radicle.unseed for a repository seeded for it (the seed record written from the main process)'
    )
  );
  const byHand = '[data-test="dapp-percall-facts"] .dapps-kv-row.action .dapps-info';
  await prompted(
    g,
    'notes',
    `window.radicle.unseed({ rid: '${RID_BY_HAND}' })`,
    r(
      'radicle-unseed-by-hand',
      'Confirm unseeding a repository the dApp did not seed (here one the user seeded by hand): no Auto-approve row',
      'radicle.unseed for a repository with no seed record of this dApp’s (no dApp’s seed is recorded against it; one another dApp seeded reads the same)',
      {
        spec: ['SPEC §6.2', 'providers/radicle.md §3', 'providers/radicle.md §9'],
      }
    ),
    async () => {
      await window.locator(byHand).click();
      await g.captureSheet(
        r(
          'radicle-unseed-by-hand-info',
          'The unseed of a repository the dApp did not seed, with the Action’s (i) open: why it always asks',
          'radicle.unseed for a repository with no seed record of this dApp’s; click the (i) of the Action',
          {
            spec: ['SPEC §6.2', 'providers/radicle.md §3'],
            variantOf: 'radicle-unseed-by-hand',
          }
        )
      );
    }
  );
  await prompted(
    g,
    'notes',
    `window.radicle.createIssue({ rid: '${RID}', title: 'Export drops the last heading', labels: ['bug', 'export'], description: 'Steps:\\n1. Open a notebook with three headings.\\n2. Export it as a file.\\n3. The third heading is missing from the export.\\n\\nSeen on 1.4.0.' })`,
    r(
      'radicle-issue-open',
      'Confirm issue: open an issue, its description as the content block',
      'radicle.createIssue with a title, two labels and a description'
    )
  );
  await prompted(
    g,
    'notes',
    `window.radicle.createIssue({ rid: '${RID}', title: 'A very long report', description: 'All work and no play. '.repeat(5500) })`,
    r(
      'radicle-issue-open-cut',
      'Confirm issue with a description longer than the prompt shows: cut, with its caption',
      'radicle.createIssue with a description of 121,000 characters',
      {
        variantOf: 'radicle-issue-open',
      }
    )
  );
  await prompted(
    g,
    'notes',
    `window.radicle.commentIssue({ rid: '${RID}', issueId: '${ISSUE}', replyTo: '${COMMENT}', body: 'Confirmed on 1.4.0 as well.' })`,
    r(
      'radicle-issue-comment',
      'Confirm comment on an issue, in reply to a comment; long identifiers cut short',
      'radicle.commentIssue with a replyTo'
    )
  );
  await prompted(
    g,
    'notes',
    `window.radicle.editIssueState({ rid: '${RID}', issueId: '${ISSUE}', state: 'solved' })`,
    r('radicle-issue-state', 'Confirm change: change an issue’s state', 'radicle.editIssueState')
  );
  await prompted(
    g,
    'notes',
    `window.radicle.commentPatch({ rid: '${RID}', patchId: '${PATCH}', revisionId: '${REVISION}', body: 'Looks right to me.' })`,
    r(
      'radicle-patch-comment',
      'Confirm comment on a patch, naming the revision',
      'radicle.commentPatch with a revisionId'
    )
  );

  // The entry for a signed write the registry has no words for. No method of
  // this Radicle provider reaches it (FEEDBACK 147): the pane's own bridge
  // asks for it here, with the method that holds the capability and has no entry.
  await window.evaluate(
    (a) => {
      const tab =
        document.querySelector('webview:not(.hidden)') || document.querySelector('webview');
      window.__galleryWrite = window.dapps.perCallPrompt(tab.getWebContentsId(), {
        provider: 'radicle',
        method: 'radicle_getIdentity',
        view: {
          facts: [{ label: 'Repository', value: a.rid, mono: true }],
          content: JSON.stringify({ rid: a.rid, note: 'a later method’s parameters' }),
        },
        rid: a.rid,
      });
    },
    { rid: RID }
  );
  await g.prompt();
  await g.captureSheet(
    r(
      'radicle-write-other',
      'Confirm write: a signed write with no entry of its own, its parameters as the content block',
      '',
      {
        reach: `${NOTES} No method of this provider raises this prompt (every signed write has an entry). The pane’s bridge asks main for a per-call prompt for radicle_getIdentity, which belongs to radicle:signing and has no entry, with a Repository and the parameters as text.`,
        rows: [147],
      }
    )
  );
  await g.reject();
});

test('prompts on a tab Freedom Agent holds', async ({ g }) => {
  test.setTimeout(300_000);
  const { window } = g;
  await g.add('notes');
  await g.pane();
  // What the prompts act on, written before the Agent takes the tab.
  await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800)} })`);
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'march.md', data: '# March\\n\\nFirst swallows on the 14th.\\n', type: 'text/markdown', visibility: 'shared' })`
  );
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'journal.md', data: ${text(350 * 1024)}, type: 'text/markdown', visibility: 'private' })`
  );
  await g.tick(60);
  await g.custody('notes', true);
  const HELD = `${NOTES} Freedom Agent holds the tab (set from the main process).`;
  const c = (state, title, call, extra = {}) => ({
    surface: 'prompt-custody',
    state,
    title,
    reach: `${HELD} The dApp calls ${call}.`,
    spec: ['SPEC §9.2', 'SPEC §10.10'],
    rows: [107, 108, 119, 120],
    ...extra,
  });
  const info = '.dapps-kv-row.action .dapps-info';

  await prompted(
    g,
    'notes',
    `window.dapp.safe.set({ key: 'draft', value: ${text(2400)} })`,
    c(
      'safe-write',
      'Safe write: the action and the size, never the key or the value',
      'dapp.safe.set',
      { spec: ['SPEC §9.2', 'providers/safe.md §9.6'] }
    ),
    async () => {
      await window.locator(info).click();
      await g.captureSheet(
        c(
          'safe-write-info',
          'Safe write with the Action’s (i) open',
          'dapp.safe.set; click the (i) of the Action',
          {
            spec: ['SPEC §9.2', 'providers/safe.md §9.6'],
            variantOf: 'safe-write',
          }
        )
      );
    }
  );
  await prompted(
    g,
    'notes',
    `window.dapp.safe.delete({ key: 'draft' })`,
    c('safe-delete', 'Safe delete', 'dapp.safe.delete', {
      spec: ['SPEC §9.2', 'providers/safe.md §9.6'],
    })
  );
  await prompted(
    g,
    'notes',
    `window.dapp.safe.get({ key: 'draft' })`,
    c(
      'safe-read',
      'Safe read: the first read of a document, with its two warnings',
      'dapp.safe.get for the first time since the page loaded',
      {
        spec: ['SPEC §9.2', 'providers/safe.md §9.6'],
      }
    )
  );

  const files = { spec: ['SPEC §9.2', 'providers/files.md §9.7'] };
  const autoInfo = '[data-test="dapp-custody-auto-row"] .dapps-info';
  await prompted(
    g,
    'notes',
    `window.dapp.files.write({ name: 'april.md', data: '# April\\n\\nRain on eleven days.\\nThe first bees on the 3rd.\\n', type: 'text/markdown', visibility: 'shared' })`,
    c(
      'file-write',
      'Write a file: a new text file, its content shown, the Auto-approve row',
      'dapp.files.write for a name it has no file under',
      { ...files, rows: [107, 108, 119, 120, 122] }
    ),
    async () => {
      await window.locator(autoInfo).click();
      await g.captureSheet(
        c(
          'file-write-auto-info',
          'Write a file with the Auto-approve (i) open',
          'dapp.files.write; click the (i) of Auto-approve',
          {
            ...files,
            rows: [122, 145],
            variantOf: 'file-write',
          }
        )
      );
      await window.locator(autoInfo).click();
      await window.locator('[data-test="dapp-custody-auto"]').check({ force: true });
      await g.captureSheet(
        c(
          'file-write-auto-on',
          'Write a file with Auto-approve switched on before Allow',
          'dapp.files.write; switch Auto-approve on',
          {
            ...files,
            rows: [122, 145],
            variantOf: 'file-write',
          }
        )
      );
    }
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.write({ name: 'march.md', data: '# March\\n\\nFirst swallows on the 14th.\\nFrost on the 20th.\\n', type: 'text/markdown', visibility: 'private' })`,
    c(
      'file-write-replaces',
      'Write a file over one it already has: the Replaces row, and the new visibility’s mark alone',
      'dapp.files.write for the name of a shared file it has, marked private',
      {
        ...files,
        rows: [107, 119, 148],
      }
    )
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.write({ name: 'almanac.txt', data: 'The year in the garden. '.repeat(192), type: 'text/plain' })`,
    c(
      'file-write-cut',
      'Write a file whose text is longer than the prompt shows: the first 2,000 characters and the caption',
      'dapp.files.write with 4,608 characters of text',
      {
        ...files,
        variantOf: 'file-write',
      }
    )
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.write({ name: 'ledger.txt', data: new TextEncoder().encode('Seed orders, by month. '.repeat(400)), type: 'text/plain' })`,
    c(
      'file-write-cut-bytes',
      'Write a long text file handed over as bytes: the caption has no total',
      'dapp.files.write with 9,200 bytes of text as a Uint8Array (over 8,000 bytes the whole length is not worked out)',
      {
        ...files,
        variantOf: 'file-write',
      }
    )
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.write({ name: 'cover.png', data: new Uint8Array(182 * 1024), type: 'image/png', visibility: 'private' })`,
    c(
      'file-write-binary',
      'Write a file that is not text: its type and size, no content',
      'dapp.files.write with image bytes',
      {
        ...files,
        variantOf: 'file-write',
      }
    )
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.writeJson({ name: 'index.json', value: { notebooks: ['march', 'april'], updated: '2026-11-02' } })`,
    c('file-write-json', 'Write a file: JSON written with writeJson', 'dapp.files.writeJson', {
      ...files,
      variantOf: 'file-write',
    })
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.delete({ name: 'journal.md' })`,
    c('file-delete', 'Delete a file', 'dapp.files.delete', files)
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.rename({ from: 'march.md', to: 'march-2026.md' })`,
    c('file-rename', 'Rename a file', 'dapp.files.rename', files)
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.copy({ from: { name: 'march.md' }, to: { name: 'march-copy.md' } })`,
    c(
      'file-copy',
      'Copy a file: one of its own, to a new name, the Auto-approve row',
      'dapp.files.copy from one of its files to a new name',
      { ...files, rows: [107, 119, 122] }
    )
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.copy({ from: { name: 'march.md' }, to: { name: 'journal.md' } })`,
    c(
      'file-copy-replaces',
      'Copy a file over one it already has: the Replaces row',
      'dapp.files.copy onto the name of a file it has',
      {
        ...files,
        rows: [148],
        variantOf: 'file-copy',
      }
    )
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.setVisibility({ name: 'march.md', visibility: 'private' })`,
    c(
      'file-visibility',
      'Change visibility: shared → private, with its standing note',
      'dapp.files.setVisibility',
      { ...files, rows: [103, 107, 119, 149] }
    )
  );
  await prompted(
    g,
    'notes',
    `window.dapp.files.setPublication({ name: 'march.md', provider: 'swarm', ref: '${hex(19)}' })`,
    c('file-publication', 'Record a publication on a file', 'dapp.files.setPublication', files)
  );
  await g.custody('notes', false);
});

test('the storage prompt', async ({ g }) => {
  const { window } = g;
  const MiB = 1024 ** 2;
  const GiB = 1024 ** 3;
  // What the dApp already holds, as the store counts it: one file's record
  // with no bytes behind it, so that no gigabyte has to be written.
  const hold = (bytes) =>
    g.main(
      (req, a) => {
        const { filesService } = req('src/main/dapps/files-service.js');
        const { authors } = filesService.load('web');
        const files = authors[a.key] || (authors[a.key] = Object.create(null));
        files['archive.bin'] = {
          id: 'gallery-no-bytes',
          name: 'archive.bin',
          visibility: 'private',
          size: a.bytes,
          type: 'application/octet-stream',
          cid: 'gallery-no-bytes',
          mtime: Date.now(),
          ctime: Date.now(),
          publications: {},
        };
        filesService.save('web');
      },
      { key: g.key('notes'), bytes }
    );
  const write = (name) =>
    `window.dapp.files.write({ name: '${name}', data: new Uint8Array(${64 * MiB}), type: 'application/octet-stream' })`;
  const s = (state, title, how, extra = {}) => ({
    surface: 'prompt-storage',
    state,
    title,
    reach: `${NOTES} ${how}`,
    spec: ['providers/files.md §8.8', 'SPEC §10.10'],
    rows: [106, 108, 143],
    ...extra,
  });
  const full =
    'Its allowance is the 1 GB every dApp starts with, and it holds 1,014 MB (as one file’s record, set from the main process with no bytes behind it). After a click on its page it writes a file of 64 MB.';

  await g.add('notes');
  await g.pane();
  await hold(1014 * MiB);
  await clickGuest(g, 'notes');
  await g.call('notes', write('big.bin'));
  await g.prompt();
  await g.captureSheet(
    s(
      'several',
      'More storage: the current allowance (1 GB) first, then the figures to pick, the cap (8 GB) the last; the slider rests on the smallest that lets the write through',
      full
    )
  );
  await window.locator('[data-test="dapp-storage-range"]').fill('0');
  await expect(window.locator('#dapp-sheet-approve')).toBeDisabled();
  await g.captureSheet(
    s(
      'at-current',
      'More storage with the slider moved back to the current allowance: Allow is disabled',
      `${full} Move the slider to its first stop.`,
      {
        variantOf: 'several',
      }
    )
  );
  await window.locator('[data-test="dapp-storage-range"]').fill('2');
  await window.locator('#sidebar-dapp-sheet .dapps-sheet-heading .dapps-info').click();
  await g.captureSheet(
    s(
      'info-open',
      'More storage with the heading’s (i) open, the slider on 4 GB',
      `${full} Move the slider to 4 GB; click the (i) of Storage allowance.`,
      {
        variantOf: 'several',
      }
    )
  );
  await g.reject();
  await expect.poll(() => g.result('notes')).toBeTruthy();

  // Total dApp storage at 16 GB: one more stop.
  await g.open('notes');
  await g.main((req) => req('src/main/dapps/grants-store.js').setPoolCap(16 * 1024 ** 3));
  await clickGuest(g, 'notes');
  await g.call('notes', write('bigger.bin'));
  await g.prompt();
  await g.captureSheet(
    s(
      'cap-16',
      'More storage with Total dApp storage at 16 GB: one more figure, the cap the last',
      `Total dApp storage is 16 GB (the pane’s Settings). ${full}`,
      { variantOf: 'several' }
    )
  );
  await g.reject();
  await expect.poll(() => g.result('notes')).toBeTruthy();

  // One figure to pick: the cap itself.
  await g.open('notes');
  await g.main((req) => req('src/main/dapps/grants-store.js').setPoolCap(8 * 1024 ** 3));
  await g.main((req, a) => req('src/main/dapps/grants-store.js').setAllowance(a.key, a.bytes), {
    key: g.key('notes'),
    bytes: 4 * GiB,
  });
  await hold(4 * GiB - 10 * MiB);
  await clickGuest(g, 'notes');
  await g.call('notes', write('biggest.bin'));
  await g.prompt();
  await g.captureSheet(
    s(
      'one',
      'More storage with one figure to pick, which is the cap',
      'Total dApp storage is 8 GB. Its allowance is 4 GB (a figure of its details page), and it holds 4,086 MB (as one file’s record, set from the main process with no bytes behind it). After a click on its page it writes a file of 64 MB.'
    )
  );
  await g.reject();
});

test('the unlock prompt and the create identity step', async ({ g }) => {
  const { window } = g;
  const LOCKED = { exists: true, sealed: false, locked: true };
  const u = (state, title, reach, extra = {}) => ({
    surface: 'unlock',
    state,
    title,
    reach,
    spec: ['SPEC §6.11', 'SPEC §10.7'],
    ...extra,
  });
  const locked =
    'The identity was unlocked once this session and is locked again (set from the main process).';
  const touchId = (on) =>
    g.main((req, v) => {
      const { ipcMain } = req('electron');
      for (const channel of ['quick-unlock:can-use-touch-id', 'quick-unlock:is-enabled']) {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => v);
      }
    }, on);

  await g.add('notes');
  await g.pane();
  await touchId(false);

  // For a call.
  await vault(g, LOCKED);
  await g.call('notes', `window.dapp.safe.get({ key: 'draft' })`);
  await g.prompt();
  const forCall = `${NOTES} ${locked} The dApp calls dapp.safe.get.`;
  await g.captureSheet(
    u(
      'for-call',
      'Unlock for a dApp’s call, password only: the dApp’s icon and “for <key>”',
      `${forCall} Touch ID is not set up (the two answers the prompt asks for, given from the main process).`
    )
  );
  // The gallery's profile has no vault file: the host's answer to a typed
  // password is stood in for with the vault's own answer to a wrong one
  // (src/main/identity/vault.js), for the rest of this test.
  await g.main((req) => {
    const { ipcMain } = req('electron');
    ipcMain.removeHandler('identity:unlock');
    ipcMain.handle('identity:unlock', () => ({ success: false, error: 'Incorrect password' }));
  });
  await window.locator('#dapp-unlock-password').fill('not the password');
  await window.locator('#dapp-sheet-approve').click();
  await expect(window.locator('[data-test="dapp-unlock-error"]')).toHaveText('Incorrect password');
  await g.captureSheet(
    u(
      'for-call-error',
      'Unlock with its error line under the field, after a wrong password',
      `${forCall} Type a wrong password; click Unlock.`,
      {
        variantOf: 'for-call',
        note: 'The line is the host’s own answer to the attempt. The gallery’s profile has no vault file, so the vault’s answer to a wrong password, “Incorrect password”, is given from the main process; with no vault file the host says “No vault found. Create one first.”.',
      }
    )
  );
  await g.reject();
  await expect.poll(() => g.result('notes')).toBeTruthy();

  // With Touch ID.
  await touchId(true);
  await g.open('notes');
  await g.call('notes', `window.dapp.safe.get({ key: 'draft' })`);
  await g.prompt();
  await expect(window.locator('[data-test="dapp-unlock-touchid"]')).toBeVisible();
  await g.captureSheet(
    u(
      'for-call-touch-id',
      'Unlock for a dApp’s call where Touch ID is set up: its button, “or”, the password',
      `${forCall} Touch ID is set up (the two answers the prompt asks for, given from the main process).`
    )
  );
  await g.reject();
  await expect.poll(() => g.result('notes')).toBeTruthy();

  // From the pane's own unlock screen, before the first unlock of a session.
  await vault(g, { exists: true, sealed: true, locked: true });
  await expect(window.locator('[data-test="dapps-unlock-screen"]')).toBeVisible();
  await window.locator('#dapps-unlock-screen-btn').click();
  await g.prompt();
  await g.captureSheet(
    u(
      'for-pane-touch-id',
      'Unlock raised by the unlock screen’s button, with Touch ID: a lock, no line under the title',
      'An identity exists and has not been unlocked this session (set from the main process); Touch ID is set up. Click Unlock on the pane’s unlock screen.'
    )
  );
  await g.reject();
  await vault(g, LOCKED);
  await expect(window.locator('#dapps-open')).toBeVisible();
  await touchId(false);
  await window.locator('#dapps-developer .dapps-section-header').click();
  await window.locator('#dapps-toggle-dev').check({ force: true });
  await g.prompt();
  await g.captureSheet(
    u(
      'for-control',
      'Unlock for one of the pane’s controls: a lock and what the unlock is for',
      `${NOTES} ${locked} Open Developer settings; switch Development realm on.`
    )
  );
  await g.reject();

  // For Add: the unlock is part of the sheet.
  await g.open('weather');
  await g.request('weather');
  await g.approve();
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Unlock');
  await g.prompt();
  await g.captureSheet(
    u(
      'for-add',
      'Unlock after Add on a consent sheet: named for the dApp being added',
      `Weather Log, not added, asks for its permissions. ${locked} Click Add.`,
      {
        spec: ['SPEC §6.11', 'SPEC §6.5'],
      }
    )
  );
  await g.reject();

  // No identity: a call opens the pane on its create identity screen.
  await vault(g, { exists: false, sealed: true, locked: true });
  await window.locator('#sidebar-close').click();
  await g.open('tides');
  await g.call('tides', `window.dapp.requestCapabilities({ capabilities: [{ id: 'files:own' }] })`);
  await expect(window.locator('[data-test="dapps-identity-screen"]')).toBeVisible();
  await g.capture(
    u(
      'create-identity-step',
      'The create identity step: a dApp’s request with no identity opens the pane on its create identity screen and waits',
      'No identity vault exists (set from the main process); the sidebar is closed. Tide Tables, not added, calls dapp.requestCapabilities.',
      {
        spec: ['SPEC §6.4', 'SPEC §10.7'],
        rows: [126],
        note: 'No prompt is drawn over the screen. Create identity opens the host’s onboarding (a dialog of the browser’s own, not part of the dApps work).',
      }
    )
  );
});
