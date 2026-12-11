// The **Seed sample files** button of the fixtures copied from the
// specification's examples/ (files/, swarm/). Those pages are the
// specification's byte for byte (the spec's S35), and the seeder is this
// repository's own: it fills the explorer, the details pages and the gallery
// and checks nothing. So serve.js adds it to their page as it serves it,
// after the page's own scripts: this file and /_common/seed.js.
//
// The button joins the page's first row of buttons, is enabled once
// `window.dapp` is there, and writes the folder's plan through
// window.dappSeed with the page's own harness (window.harness).
(function () {
  const label = location.hostname.split('.')[0];

  /** Each folder's plan: what its button writes, and the button's tooltip. */
  const PLANS = {
    files: {
      title:
        'Writes sample files of several types, sizes and both marks, for the explorer and the details page',
      plan: (S) => ({
        private: [
          [
            'README.md',
            S.text(
              '# Files check\n\nSample notes kept by the Files fixture.\n\n- both marks\n- several types and sizes\n',
              'text/markdown'
            ),
          ],
          [
            'settings.json',
            S.json({
              theme: 'dark',
              fontSize: 14,
              autosave: true,
              lastOpened: new Date().toISOString(),
            }),
          ],
          [
            'contacts.csv',
            S.text(
              'name,email,city\nAda Lovelace,ada@example.invalid,London\nGrace Hopper,grace@example.invalid,New York\n',
              'text/csv'
            ),
          ],
          [
            'journal-2026-11-14.txt',
            S.text(
              'Tested the Files provider today. Everything persisted across a restart.\n',
              'text/plain'
            ),
          ],
          ['avatar.png', S.png(256, 256, 200, 'avatar')],
          ['sunset.jpg', S.jpeg(1280, 720, 20, 'sunset')],
          ['sticker.webp', S.webp(320, 320, 120, 'sticker')],
          ['logo.svg', S.svg('logo', 260)],
          ['invoice-0042.pdf', S.pdf('Invoice 0042')],
          ['beep.wav', S.wav(1.5, 440)],
          ['backup.bin', S.bin(2.5 * 1024 * 1024)],
          ['Holiday photo – Côte d’Azur 🌊.png', S.png(640, 400, 190, 'Côte d’Azur')],
        ],
        shared: [
          ['team-photo.png', S.png(800, 500, 30, 'team')],
          [
            'shared-notes.md',
            S.text(
              '# Shared notes\n\nAdded by the Files fixture, marked shared.\n',
              'text/markdown'
            ),
          ],
          [
            'dataset.json',
            S.json({
              rows: Array.from({ length: 12 }, (_, i) => ({
                id: i + 1,
                value: Math.round(Math.sin(i) * 1000) / 10,
              })),
            }),
          ],
          ['cover.jpg', S.jpeg(600, 900, 300, 'cover')],
          ['brochure.pdf', S.pdf('Brochure')],
        ],
      }),
      summary: true,
    },
    swarm: {
      title: 'Writes a few private sample files',
      plan: (S) => ({
        private: [
          [
            'draft-post.md',
            S.text('# Hello Swarm\n\nA draft waiting to be published.\n', 'text/markdown'),
          ],
          ['hero.png', S.png(1200, 630, 160, 'hero')],
          ['feed-config.json', S.json({ topic: 'spec-check', updates: 3, lastPublished: null })],
          ['site.zip.bin', S.bin(640 * 1024)],
        ],
      }),
      summary: false,
    },
  };

  const own = PLANS[label];
  const row = document.querySelector('.row');
  if (!own || !row || document.getElementById('seed')) return;
  const button = document.createElement('button');
  button.id = 'seed';
  button.textContent = 'Seed sample files';
  button.title = own.title;
  button.disabled = !window.dapp;
  row.appendChild(button);
  button.onclick = async () => {
    const { test, clear } = window.harness;
    if (own.summary) clear();
    const n = await window.dappSeed.run(window.dapp, own.plan(window.dappSeed), test);
    const summary = document.getElementById('summary');
    if (own.summary && summary) summary.textContent = `${n} sample files written`;
  };
})();
