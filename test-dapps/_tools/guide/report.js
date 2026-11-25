// The person's answers as a page of Markdown: problems first, then notes,
// then what was skipped or not reached.

'use strict';

const { SECTIONS } = require('../../guide/steps.js');

function renderReport(progress, sections = SECTIONS) {
  const steps = sections.flatMap((s) => s.steps.map((t) => ({ ...t, section: s.title })));
  const of = (t) => progress[t.id] || {};
  const by = (mark) => steps.filter((t) => of(t).mark === mark);
  const lines = [
    '# Manual test report',
    '',
    `${by('ok').length} looked right, ${by('problem').length} had a problem, ${by('skip').length} skipped, ${steps.filter((t) => !of(t).mark).length} not reached, of ${steps.length}.`,
    '',
  ];
  const list = (title, items) => {
    if (!items.length) return;
    lines.push(`## ${title}`, '');
    for (const t of items) {
      lines.push(`- **${t.title}** (${t.section}, \`${t.id}\`)`);
      const note = (of(t).note || '').trim();
      if (note) lines.push(...note.split('\n').map((l) => `  ${l}`));
    }
    lines.push('');
  };
  list('Problems', by('problem'));
  list(
    'Notes',
    steps.filter((t) => of(t).mark !== 'problem' && (of(t).note || '').trim())
  );
  list(
    'Skipped',
    by('skip').filter((t) => !(of(t).note || '').trim())
  );
  list(
    'Not reached',
    steps.filter((t) => !of(t).mark && !(of(t).note || '').trim())
  );
  return lines.join('\n');
}

module.exports = { renderReport };
