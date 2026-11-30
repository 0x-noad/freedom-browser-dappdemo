// The sums of the dApps pages' kit (pages/scripts/dapps-page-kit.js): the
// width of a usage bar and where the allowance's two arrows lead. The kit is
// a classic script the pages load; these parts are pure, so they run here
// without a document.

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
