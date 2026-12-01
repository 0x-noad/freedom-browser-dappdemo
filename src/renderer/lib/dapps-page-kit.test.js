// The sums of the dApps pages' kit (pages/scripts/dapps-page-kit.js): the
// width of a usage bar, where the allowance's two arrows lead and where a
// row's menu goes. The kit is a classic script the pages load; these parts
// are pure, so they run here without a document.

const kit = require('../pages/scripts/dapps-page-kit.js');

const GB = 1024 ** 3;
const PRESETS = [1, 2, 4, 8].map((n) => n * GB);

describe('a usage bar (the Files tile of a details page)', () => {
  test('nothing used is no fill', () => {
    expect(kit.meterWidth(0, GB)).toBe('0');
    expect(kit.meterWidth(-1, GB)).toBe('0');
    expect(kit.meterWidth(NaN, GB)).toBe('0');
    expect(kit.meterWidth(10, 0)).toBe('0');
  });

  test('anything used is at least a sliver, and the share is not rounded to whole percents', () => {
    // 425 KB of 1 GB is 0.04%: it used to round to a bar of no width.
    expect(kit.meterWidth(425 * 1024, GB)).toBe('max(3px, 0.0405%)');
    expect(kit.meterWidth(20, GB)).toBe('max(3px, 0%)');
    expect(kit.meterWidth(GB / 3, GB)).toBe('max(3px, 33.3333%)');
    expect(kit.meterWidth(GB / 2, GB)).toBe('max(3px, 50%)');
  });

  test('more than the allowance is a full bar', () => {
    expect(kit.meterWidth(3 * GB, 2 * GB)).toBe('max(3px, 100%)');
  });
});

describe('the allowance arrows (providers/files.md §8.8)', () => {
  const steps = (current, cap = 8 * GB) => kit.allowanceSteps(current, PRESETS, cap);

  test('up is the next larger preset, down the next smaller', () => {
    expect(steps(2 * GB)).toEqual({ up: 4 * GB, down: 1 * GB });
    expect(steps(4 * GB)).toEqual({ up: 8 * GB, down: 2 * GB });
  });

  test('an arrow has nowhere to go at the end of the range', () => {
    expect(steps(1 * GB)).toEqual({ up: 2 * GB, down: null });
    expect(steps(8 * GB)).toEqual({ up: null, down: 4 * GB });
  });

  test('no preset above the pool cap is offered', () => {
    expect(steps(2 * GB, 4 * GB)).toEqual({ up: 4 * GB, down: 1 * GB });
    expect(steps(4 * GB, 4 * GB)).toEqual({ up: null, down: 2 * GB });
    // A cap that is no preset itself: the presets beneath it.
    expect(steps(4 * GB, 6 * GB)).toEqual({ up: null, down: 2 * GB });
    // An allowance left above a cap that was lowered since: only down, to the cap's presets.
    expect(steps(8 * GB, 4 * GB)).toEqual({ up: null, down: 4 * GB });
  });

  test('a figure that is no preset steps to the nearest one in each direction', () => {
    expect(steps(3 * GB)).toEqual({ up: 4 * GB, down: 2 * GB });
    expect(steps(1024)).toEqual({ up: 1 * GB, down: null });
    expect(steps(12 * GB, 16 * GB)).toEqual({ up: null, down: 8 * GB });
  });

  test('the presets are taken in order whatever order they come in', () => {
    expect(kit.allowanceSteps(2 * GB, [8 * GB, 1 * GB, 4 * GB, 2 * GB], 8 * GB)).toEqual({
      up: 4 * GB,
      down: 1 * GB,
    });
  });
});

describe('a row’s menu, placed against the window (freedom://files)', () => {
  const view = { width: 1000, height: 600 };
  const menu = { width: 200, height: 120 };
  const at = (trigger, opts) => kit.floatPosition(trigger, menu, view, opts);
  const row = (top, right = 980) => ({ top, bottom: top + 28, left: right - 28, right });

  test('under its button, its right edge on the button’s', () => {
    expect(at(row(100), { align: 'right' })).toEqual({ top: 134, left: 780 });
    expect(at(row(100))).toEqual({ top: 134, left: 952 - 160 });
  });

  test('above the button when there is no room beneath (the last rows of the table)', () => {
    // 560 + 28 + 6 + 120 runs past the window: 560 - 6 - 120.
    expect(at(row(560), { align: 'right' })).toEqual({ top: 434, left: 780 });
    // Exactly fits beneath: stays beneath.
    expect(at(row(438), { align: 'right' }).top).toBe(472);
  });

  test('beneath all the same when there is no room above either', () => {
    const short = { width: 1000, height: 150 };
    expect(kit.floatPosition(row(60), menu, short, { align: 'right' }).top).toBe(94);
  });

  test('never off the window’s left or right edge', () => {
    expect(at(row(100, 100), { align: 'right' }).left).toBe(8);
    expect(at({ top: 100, bottom: 128, left: 950, right: 978 }).left).toBe(792);
  });

  test('the places of the Location column and filter: one icon each, private in its own tone', () => {
    expect(Object.keys(kit.PLACES)).toEqual(['private', 'swarm', 'radicle']);
    expect(kit.PLACES.private).toEqual({ icon: 'lock', label: 'Private', tone: 'private' });
    expect(kit.PLACES.swarm).toEqual({ icon: 'swarm', label: 'Swarm', provider: 'swarm' });
    expect(kit.PLACES.radicle).toEqual({ icon: 'radicle', label: 'Radicle', provider: 'radicle' });
  });
});
