// One state of one surface, as three files under docs/dapps-gallery/:
// `<surface>/<state>.dark.png`, `.light.png` (the surface alone) and `.html`
// (its DOM as it stood, in a shell that carries the ancestors' classes and
// attributes, with the app's stylesheets linked from the shared css/ folder).
// The saved page is then opened on its own and photographed again: a state
// whose page does not look like its screenshot fails the run.

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');

const png = require('./png');

const REPO = path.resolve(__dirname, '..', '..', '..');
const RENDERER = path.join(REPO, 'src', 'renderer');
const OUT = path.join(REPO, 'docs', 'dapps-gallery');
const WORK = path.join(REPO, 'test-results', 'dapps-gallery');
const ENTRIES = path.join(WORK, 'entries');

// The tolerance of test-e2e/renderer-screenshots.spec.js (`COMPARE`).
const THRESHOLD = 0.15;
const MAX_DIFF_RATIO = 0.002;
const SHOT = { animations: 'disabled', caret: 'hide' };
// Two screenshots of one state are not the same bytes every time: a pixel or
// a few on the edge of an icon or a switch come out another colour, and a
// tinted box or a line of grey text can come out one shade off in a few
// hundred pixels (seen: one picture in ten). A picture is the same as the
// one on disk when no more than SAME_PICTURE of its pixels differ from it by
// more than SAME_SHADE (of 255) in a channel and the page saved beside it is
// the one on disk too; the one on disk is then kept.
const SAME_PICTURE = 16;
const SAME_SHADE = 2;

/** The window's content size, the same for every state. */
const WINDOW = { width: 1200, height: 800 };

// -- in the page -------------------------------------------------------------

/**
 * Runs in the surface's page. Returns the root's markup with form state
 * written into attributes, what was not drawn outside `keep` taken out, the
 * chain of ancestors, the stylesheets and the images.
 */
function snapshotInPage({ root: rootSelector, keep, underSheet }) {
  const root = document.querySelector(rootSelector);
  if (!root) throw new Error(`no element ${rootSelector}`);
  const kept = keep.flatMap((s) => [...document.querySelectorAll(s)]);
  const inKept = (n) => kept.some((k) => k === n || k.contains(n) || n.contains(k));
  const rect = root.getBoundingClientRect();
  const clone = root.cloneNode(true);
  const live = [root, ...root.querySelectorAll('*')];
  const copy = [clone, ...clone.querySelectorAll('*')];
  const images = [];
  const drop = [];
  let scrolled = false;
  live.forEach((n, i) => {
    const c = copy[i];
    const tag = n.tagName;
    if (tag === 'SCRIPT' || tag === 'WEBVIEW' || tag === 'LINK' || tag === 'TEMPLATE') {
      drop.push(c);
      return;
    }
    if (n !== root && !inKept(n) && getComputedStyle(n).display === 'none') {
      drop.push(c);
      return;
    }
    if (tag === 'INPUT') {
      if (n.type === 'checkbox' || n.type === 'radio') c.toggleAttribute('checked', n.checked);
      else if (n.type !== 'file') c.setAttribute('value', n.value);
    } else if (tag === 'TEXTAREA') c.textContent = n.value;
    else if (tag === 'OPTION') c.toggleAttribute('selected', n.selected);
    else if (tag === 'IMG' && n.getAttribute('src')) {
      images.push(n.src);
      c.setAttribute('src', `@@GALLERY-IMG-${images.length - 1}@@`);
      c.removeAttribute('srcset');
    }
    if (n.scrollTop || n.scrollLeft) {
      c.setAttribute('data-gallery-scroll', `${n.scrollLeft},${n.scrollTop}`);
      scrolled = true;
    }
  });
  for (const c of drop) c.remove();
  // Comments are the implementation's notes, not the surface.
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  for (const c of comments) c.remove();
  // A session's id is its start and six characters drawn at random
  // (activity-log.js newSession). The start is the gallery clock's; the
  // random half is written as zeros, or no two runs would save the same page.
  // Two things that are not on screen and depend on when the capture falls:
  // the address bar's list of suggestions, closed, keeps what it last held;
  // and under a sheet the pane's Activity log may or may not have its latest
  // row yet. Both are saved empty.
  for (const c of clone.querySelectorAll('#autocomplete-dropdown')) {
    c.replaceChildren();
    c.removeAttribute('style');
  }
  if (underSheet) for (const c of clone.querySelectorAll('#dapps-log')) c.replaceChildren();
  for (const c of [clone, ...clone.querySelectorAll('[data-session]')]) {
    const id = c.getAttribute('data-session');
    if (id) c.setAttribute('data-session', id.replace(/-[0-9a-f]{6}$/, '-000000'));
  }
  // A visit's id begins with its session's (the details page's activity).
  for (const c of clone.querySelectorAll('[data-visit]')) {
    const id = c.getAttribute('data-visit');
    c.setAttribute('data-visit', id.replace(/^(\d+)-[0-9a-f]{6}\//, '$1-000000/'));
  }
  clone.setAttribute('data-gallery-root', '');

  const attrs = (n) => Object.fromEntries([...n.attributes].map((a) => [a.name, a.value]));
  const ancestors = [];
  for (let n = root.parentElement; n && n !== document.body; n = n.parentElement)
    ancestors.unshift({
      tag: n.tagName.toLowerCase(),
      attrs: attrs(n),
      // A container that rules are asked against (`@container`) keeps a box of its width.
      container:
        getComputedStyle(n).containerType === 'normal' ? null : n.getBoundingClientRect().width,
    });
  const isBody = root === document.body;
  const sheets = [];
  for (const s of document.styleSheets) {
    if (s.href) sheets.push({ href: s.href });
    else if (s.ownerNode?.tagName === 'STYLE') sheets.push({ text: s.ownerNode.textContent });
  }
  return {
    html: clone.outerHTML,
    rect: { width: Math.round(rect.width), height: Math.round(rect.height) },
    at: [rect.left + window.scrollX, rect.top + window.scrollY],
    doc: [
      document.documentElement.clientWidth,
      Math.max(document.documentElement.scrollHeight, window.innerHeight),
    ],
    htmlAttrs: attrs(document.documentElement),
    bodyAttrs: isBody ? {} : attrs(document.body),
    isBody,
    ancestors,
    sheets,
    images,
    scrolled,
    title: document.title,
  };
}

/** Runs in the surface's page: the colour drawn behind the root, in the theme now set. */
function backgroundInPage(rootSelector) {
  const root = document.querySelector(rootSelector);
  for (let n = root; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor;
    const m = /rgba?\(([^)]+)\)/.exec(bg);
    if (!m) continue;
    const parts = m[1].split(/[,/\s]+/).filter(Boolean);
    const alpha = parts.length > 3 ? parseFloat(parts[3]) : 1;
    if (alpha >= 1) return bg;
  }
  return null;
}

/** Runs in the check page: how many pixels of two PNGs differ beyond the threshold (YIQ, as pixelmatch). */
async function compareInPage({ a, b, threshold, slack = 0 }) {
  const load = async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  };
  const [x, y] = await Promise.all([load(a), load(b)]);
  // `slack`: a part of a page that lies on a part of a pixel there is a pixel
  // taller or wider in one of the two; what both hold is compared.
  if (Math.abs(x.width - y.width) > slack || Math.abs(y.height - x.height) > slack)
    return { size: [x.width, x.height, y.width, y.height], differing: -1, total: 0 };
  const width = Math.min(x.width, y.width);
  const height = Math.min(x.height, y.height);
  const max = 35215 * threshold * threshold;
  let differing = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = (row * x.width + col) * 4;
      const j = (row * y.width + col) * 4;
      const dr = x.data[i] - y.data[j];
      const dg = x.data[i + 1] - y.data[j + 1];
      const db = x.data[i + 2] - y.data[j + 2];
      if (!dr && !dg && !db) continue;
      const dy = dr * 0.29889531 + dg * 0.58662247 + db * 0.11448223;
      const di = dr * 0.59597799 - dg * 0.2741761 - db * 0.32180189;
      const dq = dr * 0.21147017 - dg * 0.52261711 + db * 0.31114694;
      if (0.5053 * dy * dy + 0.299 * di * di + 0.1957 * dq * dq > max) differing++;
    }
  }
  return { differing, total: width * height };
}

/** Runs in the check page: how many pixels of two PNGs differ by more than `shade` in a channel; -1 when their sizes differ. */
async function differInPage({ a, b, shade }) {
  const load = async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  };
  const [x, y] = await Promise.all([load(a), load(b)]);
  if (x.width !== y.width || y.height !== x.height) return -1;
  let differing = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    if (
      Math.abs(x.data[i] - y.data[i]) > shade ||
      Math.abs(x.data[i + 1] - y.data[i + 1]) > shade ||
      Math.abs(x.data[i + 2] - y.data[i + 2]) > shade
    )
      differing++;
  }
  return differing;
}

/** Runs in the check page: screenfuls of one page, each a PNG taken with the page scrolled to `at`, as one picture's RGBA bytes. */
async function stitchInPage({ tiles, width, height, clip }) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (const t of tiles) {
    const bytes = Uint8Array.from(atob(t.png), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    ctx.drawImage(bitmap, 0, t.at);
  }
  const c = clip || { x: 0, y: 0, width, height };
  const out = ctx.getImageData(c.x, c.y, c.width, c.height).data;
  let s = '';
  for (let i = 0; i < out.length; i += 0x8000)
    s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
  return btoa(s);
}

// -- on disk -----------------------------------------------------------------

const escapeAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const attrText = (attrs) =>
  Object.entries(attrs)
    .map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`))
    .join('');

/** Copies an app stylesheet, and what it imports or draws from, into css/; returns its path there. */
function copyStylesheet(file, copied) {
  const rel = path.relative(RENDERER, file);
  if (rel.startsWith('..')) throw new Error(`a stylesheet outside src/renderer: ${file}`);
  const dest = path.join(OUT, 'css', rel);
  if (copied.has(file)) return dest;
  copied.add(file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
  if (path.extname(file) !== '.css') return dest;
  const text = fs.readFileSync(file, 'utf8');
  const refs = [
    ...text.matchAll(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)['"]?\s*\)?/g),
    ...text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g),
  ].map((m) => m[1]);
  for (const ref of refs) {
    if (/^(data:|https?:|#)/.test(ref)) continue;
    const target = path.resolve(path.dirname(file), ref.split(/[?#]/)[0]);
    if (fs.existsSync(target) && fs.statSync(target).isFile()) copyStylesheet(target, copied);
  }
  return dest;
}

const IMAGE_TYPES = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/svg+xml': '.svg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/x-icon': '.ico',
};

/** An image's bytes and extension: a data: address, a file of the app, or one read through the page. */
async function imageBytes(page, src) {
  if (src.startsWith('data:')) {
    const m = /^data:([^;,]+)?((?:;[^;,]+)*?)(;base64)?,(.*)$/s.exec(src);
    const bytes = m[3] ? Buffer.from(m[4], 'base64') : Buffer.from(decodeURIComponent(m[4]));
    return { bytes, ext: IMAGE_TYPES[m[1]] || '.bin' };
  }
  if (src.startsWith('file:')) {
    const file = fileURLToPath(src);
    return { bytes: fs.readFileSync(file), ext: path.extname(file) || '.bin' };
  }
  const got = await page.evaluate(async (u) => {
    const r = await fetch(u);
    const buf = new Uint8Array(await r.arrayBuffer());
    let s = '';
    for (const b of buf) s += String.fromCharCode(b);
    return { b64: btoa(s), type: (r.headers.get('content-type') || '').split(';')[0] };
  }, src);
  return { bytes: Buffer.from(got.b64, 'base64'), ext: IMAGE_TYPES[got.type] || '.bin' };
}

class Gallery {
  constructor({ electronApp, window, counter = { n: 0 }, orderBase = '' }) {
    this.electronApp = electronApp;
    this.window = window;
    this.copied = new Set();
    this.checkPage = null;
    this.counter = counter;
    this.orderBase = orderBase;
  }

  /** The page the saved files are opened in, on their own: a window of the same Freedom, the same size. */
  async check(size = WINDOW) {
    if (this.checkPage) {
      await this.resizeCheck(size);
      return this.checkPage;
    }
    const opened = this.electronApp.waitForEvent('window');
    await this.electronApp.evaluate(async ({ BrowserWindow }, size) => {
      const win = new BrowserWindow({
        ...size,
        useContentSize: true,
        show: false,
        webPreferences: { partition: 'gallery-check', sandbox: true, contextIsolation: true },
      });
      globalThis.__FREEDOM_GALLERY_CHECK__ = win;
      win.showInactive();
      await win.loadURL('about:blank');
    }, WINDOW);
    this.checkPage = await opened;
    this.checkSize = WINDOW;
    await this.resizeCheck(size);
    return this.checkPage;
  }

  /**
   * An internal page, whole, or one part of it (`part`, a selector: cut out
   * of the screenfuls it lies in). Its own view is its tab's (the window less the
   * toolbar) and no taller than the display lets the window be, so a page
   * that holds more is photographed a screenful at a time, from the top, and
   * the screenfuls are put together; the scrollbar's strip is left out, so
   * the picture is as wide as the page is laid out. Where the system draws its
   * scrollbars over the page instead (macOS with no mouse attached) there is
   * no strip: a thumb shows over the page for a moment after each scroll, and
   * it is hidden while the page is photographed. The page is left at its top.
   */
  async pageShot(page, part) {
    const m = await page.evaluate((selector) => {
      const r = selector ? document.querySelector(selector).getBoundingClientRect() : null;
      return {
        width: document.documentElement.clientWidth,
        inner: window.innerWidth,
        view: window.innerHeight,
        total: Math.max(document.documentElement.scrollHeight, window.innerHeight),
        fixed: [...document.querySelectorAll('.dp-menu.float')].length,
        clip: r && {
          x: Math.round(r.left + window.scrollX),
          y: Math.round(r.top + window.scrollY),
          width: Math.round(r.width),
          height: Math.round(r.height),
        },
      };
    }, part || null);
    if (m.total > m.view && m.fixed)
      throw new Error(
        'a row’s menu is open on a page that scrolls: it is placed against the window and would be in every screenful; give the page fewer rows'
      );
    // A scrollbar drawn over the page takes none of its width.
    const overlaid = m.total > m.view && m.width === m.inner;
    // A sheet made in script: the pages' policy allows no style written into them.
    if (overlaid)
      await page.evaluate(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('html::-webkit-scrollbar { display: none; }');
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        window.__galleryNoThumb = sheet;
      });
    const tiles = [];
    try {
      for (let top = 0; top < m.total; top += m.view) {
        const at = Math.min(top, m.total - m.view);
        if (m.clip && (at + m.view <= m.clip.y || at >= m.clip.y + m.clip.height)) continue;
        // Drawn before it is photographed: a screenshot of the tab takes the
        // frame on screen, which is the last one until the page has painted.
        await page.evaluate(async (y) => {
          if (window.scrollY !== y) window.scrollTo(0, y);
          const frame = () =>
            new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          await frame();
          await frame();
        }, at);
        tiles.push({ at, png: (await page.screenshot(SHOT)).toString('base64') });
      }
      if (m.total > m.view) await page.evaluate(() => window.scrollTo(0, 0));
    } finally {
      if (overlaid)
        await page.evaluate(() => {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
            (sheet) => sheet !== window.__galleryNoThumb
          );
          delete window.__galleryNoThumb;
        });
    }
    const check = await this.check(this.checkSize || WINDOW);
    const raw = await check.evaluate(stitchInPage, {
      tiles,
      width: m.width,
      height: m.total,
      clip: m.clip,
    });
    const size = m.clip || { width: m.width, height: m.total };
    return png.encode(size.width, size.height, Buffer.from(raw, 'base64'));
  }

  /**
   * A part of a page, photographed in its saved page. On its own page it lay
   * at some fraction of a pixel (the rows over it are 19.5 high), and where a
   * line of text lands depends on that fraction: the saved part is moved to
   * the same fraction before it is photographed, and cut out as `pageShot`
   * cuts it.
   */
  async partAgain(check, at) {
    const clip = await check.evaluate(([x, y]) => {
      const html = document.documentElement;
      html.style.removeProperty('padding-left');
      html.style.removeProperty('padding-top');
      const root = document.querySelector('[data-gallery-root]');
      const r = root.getBoundingClientRect();
      const part = (v) => ((v % 1) + 1) % 1;
      html.style.setProperty('padding-left', `${part(x - r.left)}px`, 'important');
      html.style.setProperty('padding-top', `${part(y - r.top)}px`, 'important');
      const moved = root.getBoundingClientRect();
      return {
        x: Math.round(moved.left),
        y: Math.round(moved.top),
        width: Math.round(moved.width),
        height: Math.round(moved.height),
      };
    }, at);
    const need = { width: clip.x + clip.width, height: clip.y + clip.height };
    const size = {
      width: Math.max(this.checkSize.width, need.width),
      height: Math.max(this.checkSize.height, need.height),
    };
    await this.resizeCheck(size);
    const png64 = (await check.screenshot(SHOT)).toString('base64');
    const raw = await check.evaluate(stitchInPage, {
      tiles: [{ at: 0, png: png64 }],
      ...size,
      clip,
    });
    return png.encode(clip.width, clip.height, Buffer.from(raw, 'base64'));
  }

  /** A file of text beside a surface's states: a sample of what a control writes outside the app. */
  text(surface, name, content) {
    const dir = path.join(OUT, surface);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }

  async resizeCheck(size) {
    if (this.checkSize.width === size.width && this.checkSize.height === size.height) return;
    // The page's size, set over the window's own: no display is too short for it.
    await this.checkPage.setViewportSize(size);
    this.checkSize = size;
    await this.checkPage.waitForFunction(
      (s) => window.innerWidth === s.width && window.innerHeight === s.height,
      size
    );
  }

  /**
   * Captures one state. `def`:
   *   surface, state     the folder and the file name
   *   title              one line a person reads
   *   reach              the fixture and the steps that produce it
   *   spec, rows         the sections it draws; the FEEDBACK rows it shows
   *   root               the selector of the surface (the pane by default)
   *   keep               what stays in the page though it is not drawn
   *   page               the Playwright page it is on (the window by default)
   *   variantOf          the state this one is another capture of
   *   viewport           the window's size, when the state is of another size than WINDOW
   *   note               anything a reader must know that the page cannot say
   */
  async capture(def) {
    const page = def.page || this.window;
    const root = def.root || '#sidebar';
    const keep = def.keep || ['#tab-dapps', '#sidebar-dapp-sheet'];
    const dir = path.join(OUT, def.surface);
    fs.mkdirSync(path.join(dir, 'img'), { recursive: true });
    const base = path.join(dir, def.state);

    // Nothing is hovered and nothing is focused: neither can be said in a page that runs no script.
    // The mouse rests on the title bar: over the page's own view the window
    // never hears it leave, and the control it left stays drawn as hovered.
    if (def.park !== false) await page.mouse.move(...(def.park || [WINDOW.width / 2, 12]));
    if (def.keepFocus !== true)
      await page.evaluate(() => {
        const a = document.activeElement;
        if (a && a !== document.body && typeof a.blur === 'function') a.blur();
      });
    // What is drawn has stopped moving: a transition half way is no state.
    const settled = () =>
      page.evaluate(async () => {
        const frame = () =>
          new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await frame();
        const running = document.getAnimations().filter((a) => {
          const t = a.effect?.getComputedTiming?.();
          return a.playState === 'running' && t && Number.isFinite(t.endTime);
        });
        await Promise.race([
          Promise.allSettled(running.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
        await frame();
      });
    await settled();

    const locator = page.locator(root);
    const setTheme = (theme) =>
      page.evaluate((t) => {
        if (t === 'light') document.documentElement.setAttribute('data-theme', 'light');
        else document.documentElement.removeAttribute('data-theme');
      }, theme);
    const original = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const shots = {};
    const backgrounds = {};
    let snap = null;
    const themeNow = () =>
      page.evaluate(() =>
        document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
      );
    for (const theme of ['dark', 'light']) {
      // An internal page's theme is stamped on it again whenever a setting is
      // saved (webview-preload.js): a picture taken across that is taken again.
      for (let turn = 0; ; turn++) {
        await setTheme(theme);
        // A colour that eases from one theme to the other (a switch) has arrived.
        await settled();
        if (theme === 'dark')
          snap = await page.evaluate(snapshotInPage, {
            root,
            keep,
            underSheet: def.underSheet === true,
          });
        backgrounds[theme] = await page.evaluate(backgroundInPage, root);
        shots[theme] =
          def.page || def.fractional
            ? await this.pageShot(page, snap.isBody ? null : root)
            : await locator.screenshot(SHOT);
        if ((await themeNow()) === theme) break;
        if (turn === 4) throw new Error(`${def.surface}/${def.state}: the theme would not hold`);
      }
    }
    await setTheme(original === 'light' ? 'light' : 'dark');

    // Images: beside the page, named by their bytes.
    let html = snap.html;
    for (const [i, src] of snap.images.entries()) {
      const { bytes, ext } = await imageBytes(page, src);
      const name = `${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12)}${ext}`;
      fs.writeFileSync(path.join(dir, 'img', name), bytes);
      html = html.replaceAll(`@@GALLERY-IMG-${i}@@`, `img/${name}`);
    }
    if (!fs.readdirSync(path.join(dir, 'img')).length) fs.rmdirSync(path.join(dir, 'img'));

    const links = snap.sheets
      .map((s) => {
        if (s.text !== undefined) return `<style>${s.text}</style>`;
        const dest = copyStylesheet(fileURLToPath(s.href), this.copied);
        return `<link rel="stylesheet" href="${path.relative(dir, dest).split(path.sep).join('/')}">`;
      })
      .join('\n');
    const { width, height } = snap.rect;
    const { 'data-theme': _theme, ...htmlAttrs } = snap.htmlAttrs;
    // Behind a part of an internal page is the page's gradient, which spans
    // the whole document: the part keeps the piece of it that lay behind it.
    const behind = def.page
      ? `body { background: var(--page-gradient) no-repeat ${-snap.at[0]}px ${-snap.at[1]}px / ${snap.doc[0]}px ${snap.doc[1]}px !important; }`
      : `body { background: ${backgrounds.dark || 'transparent'} !important; }
html[data-theme='light'] body { background: ${backgrounds.light || 'transparent'} !important; }`;
    const shell = snap.isBody
      ? ''
      : `
html, body { margin: 0 !important; padding: 0 !important; }
body { display: block !important; position: static !important; width: auto !important; height: auto !important; min-height: 0 !important; overflow: visible !important; }
${behind}
[data-gallery-ancestor] { display: contents !important; }
[data-gallery-container] { display: block !important; position: static !important; float: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; width: var(--gallery-width) !important; min-width: 0 !important; max-width: none !important; height: auto !important; min-height: 0 !important; overflow: visible !important; background: none !important; box-shadow: none !important; transform: none !important; }
[data-gallery-root] { box-sizing: border-box !important; position: relative !important; inset: auto !important; float: none !important; flex: none !important; margin: 0 !important; transform: none !important; width: ${width}px !important; height: ${height}px !important; min-width: 0 !important; max-width: none !important; min-height: 0 !important; max-height: none !important; }`;
    const open = snap.ancestors
      .map((a) =>
        a.container === null
          ? `<${a.tag}${attrText(a.attrs)} data-gallery-ancestor>`
          : `<${a.tag}${attrText({ ...a.attrs, style: `${a.attrs.style ? `${a.attrs.style}; ` : ''}--gallery-width: ${a.container}px` })} data-gallery-ancestor data-gallery-container>`
      )
      .join('');
    const close = snap.ancestors
      .slice()
      .reverse()
      .map((a) => `</${a.tag}>`)
      .join('');
    const scroll = snap.scrolled
      ? `\n<script data-gallery>for (const n of document.querySelectorAll('[data-gallery-scroll]')) { const [x, y] = n.dataset.galleryScroll.split(','); n.scrollLeft = Number(x); n.scrollTop = Number(y); }</script>`
      : '';
    const id = `${def.surface}/${def.state}`;
    const entry = {
      id,
      surface: def.surface,
      state: def.state,
      title: def.title,
      reach: def.reach,
      files: {
        dark: `${id}.dark.png`,
        light: `${id}.light.png`,
        html: `${id}.html`,
      },
      size: [width, height],
      spec: def.spec || [],
      rows: def.rows || [],
      ...(def.variantOf ? { variantOf: `${def.surface}/${def.variantOf}` } : {}),
      ...(def.note ? { note: def.note } : {}),
      ...(def.viewport ? { viewport: [def.viewport.width, def.viewport.height] } : {}),
      ...(def.tolerance ? { tolerance: def.tolerance } : {}),
      // Elsewhere the surface is upstream's: the state names what of it is the dApps work's.
      ...(def.own ? { own: def.own } : {}),
      order: `${this.orderBase}:${String(this.counter.n++).padStart(3, '0')}`,
    };
    const doc = `<!doctype html>
<!-- docs/dapps-gallery: ${def.surface}/${def.state}. Dark as it stands; add data-theme="light" to <html> for light. -->
<html${attrText(htmlAttrs)}>
<head>
<meta charset="utf-8">
<title>${escapeAttr(`${def.surface}/${def.state}: ${def.title}`)}</title>
<meta name="dapps-gallery" content="${escapeAttr(JSON.stringify(entry))}">
${links}
<style data-gallery>${shell}
</style>
</head>
${snap.isBody ? html : `<body${attrText(snap.bodyAttrs)}>${open}${html}${close}</body>`}${scroll}
</html>
`;
    // The page as it is drawn, without its entry of the index (a state's
    // place in the run moves when another is added before it).
    const drawn = (text) => text.replace(/^<meta name="dapps-gallery"[^\n]*\n/m, '');
    const pageOnDisk = fs.existsSync(`${base}.html`)
      ? fs.readFileSync(`${base}.html`).toString()
      : null;
    const samePage = pageOnDisk !== null && drawn(pageOnDisk) === drawn(doc);
    fs.writeFileSync(`${base}.html`, doc);

    // The screenshots: written, unless the one on disk is the same picture
    // of the same page. A change of a few pixels that the page shows too
    // (a colon taken off a label) is a change, and is written.
    // An internal page is checked on a window of the picture's own size: as
    // wide as the page is laid out and as tall as all it holds.
    const view = def.viewport || (def.page && snap.isBody ? { width, height } : WINDOW);
    const check = await this.check(view);
    for (const theme of ['dark', 'light']) {
      const file = `${base}.${theme}.png`;
      const onDisk = fs.existsSync(file) ? fs.readFileSync(file) : null;
      if (onDisk && !onDisk.equals(shots[theme])) {
        const differing = await check.evaluate(differInPage, {
          a: onDisk.toString('base64'),
          b: shots[theme].toString('base64'),
          shade: SAME_SHADE,
        });
        if (samePage && differing >= 0 && differing <= SAME_PICTURE) {
          // Kept, and marked as made by this run (a full run removes what it did not make).
          const now = new Date();
          fs.utimesSync(file, now, now);
          continue;
        }
      }
      fs.writeFileSync(file, shots[theme]);
    }

    // The self-check: the saved page, on its own, in both themes.
    if (def.check !== false) {
      await check.goto(pathToFileURL(`${base}.html`).href);
      for (const theme of ['dark', 'light']) {
        await check.evaluate((t) => {
          if (t === 'light') document.documentElement.setAttribute('data-theme', 'light');
          else document.documentElement.removeAttribute('data-theme');
        }, theme);
        // A page whole is its window (its height may end on a part of a pixel).
        // A part of a page, and a part of the window that floats on a part of a
        // pixel (`fractional`), is put on the same part of a pixel before it is compared.
        let again;
        if (def.page && snap.isBody) again = await check.screenshot(SHOT);
        else if (def.page || def.fractional) again = await this.partAgain(check, snap.at);
        else again = await check.locator('[data-gallery-root]').screenshot(SHOT);
        const r = await check.evaluate(compareInPage, {
          a: shots[theme].toString('base64'),
          b: again.toString('base64'),
          threshold: THRESHOLD,
          slack: def.page || def.fractional ? 1 : 0,
        });
        const allowed = def.tolerance ?? MAX_DIFF_RATIO;
        if (r.differing < 0 || r.differing / r.total > allowed) {
          const kept = path.join(WORK, 'failed', `${def.surface}__${def.state}.${theme}`);
          fs.mkdirSync(path.dirname(kept), { recursive: true });
          fs.writeFileSync(`${kept}.live.png`, shots[theme]);
          fs.writeFileSync(`${kept}.page.png`, again);
          throw new Error(
            r.differing < 0
              ? `${def.surface}/${def.state} (${theme}): the saved page is ${r.size[2]}×${r.size[3]}, the screenshot ${r.size[0]}×${r.size[1]}`
              : `${def.surface}/${def.state} (${theme}): the saved page differs from the screenshot in ${r.differing} of ${r.total} pixels (${((100 * r.differing) / r.total).toFixed(2)}%, allowed ${(100 * allowed).toFixed(2)}%); both kept as ${kept}.*.png`
          );
        }
      }
    }

    fs.mkdirSync(ENTRIES, { recursive: true });
    fs.writeFileSync(
      path.join(ENTRIES, `${def.surface}__${def.state}.json`),
      `${JSON.stringify(entry, null, 2)}\n`
    );
    return entry;
  }
}

module.exports = { Gallery, OUT, WORK, ENTRIES, WINDOW, REPO, RENDERER };
