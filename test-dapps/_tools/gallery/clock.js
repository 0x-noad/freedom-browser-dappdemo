// The gallery's clock, preloaded into Freedom's main process (`electron -r`)
// before any of its code runs: `Date.now()` and `new Date()` answer a fixed
// moment that moves only when the gallery says so, so every time the dApps
// work stamps (a log line, a file's dates, a session's start) is the same on
// every run. Timers are not touched. Only the gallery loads this file.

'use strict';

const start = Number(process.env.FREEDOM_GALLERY_CLOCK);
if (Number.isFinite(start) && start > 0) {
  const RealDate = Date;
  let now = start;
  class GalleryDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(now);
      else super(...args);
    }
    static now() {
      return now;
    }
  }
  globalThis.Date = GalleryDate;
  globalThis.__FREEDOM_GALLERY_CLOCK__ = {
    now: () => now,
    set(ms) {
      now = ms;
      return now;
    },
    advance(ms) {
      now += ms;
      return now;
    },
  };
}
