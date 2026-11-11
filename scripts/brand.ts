/**
 * Draw the game's icons and its link-preview picture afresh, into apps/web/public:
 *
 *   favicon.ico             16, 32 and 48 pixels: for browsers that take no SVG, and for /favicon.ico
 *   apple-touch-icon.png    180 pixels on the pit's floor colour (iOS paints what is see-through black)
 *   icon-192.png, icon-512.png, icon-maskable-512.png    the icons site.webmanifest lists
 *   og.png                  1200 by 630: the picture a link to the game shows (PREVIEW in pages.ts)
 *
 * The icons are drawn from favicon.svg, the logo. The preview is a picture of the game itself: the
 * main menu with its pit held still (the "Still" setting, one fixed moment of one practice session),
 * so it is the same picture every time. A dev server of its own is started for it and stopped after.
 *
 * Run it after changing the logo, the main menu's pit or the game's name: `npm run brand`. The files
 * are committed, and `npm test` checks they are all there and the right size.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, chromium } from 'playwright';
import { createServer } from 'vite';
import { PREVIEW } from '../apps/web/src/pages.ts';

const WEB = fileURLToPath(new URL('../apps/web/', import.meta.url));
const PUBLIC = `${WEB}public/`;
const FLOOR = '#071a1b';
/** The port the preview's own dev server asks for; it takes the next free one when this is taken. */
const PORT = 5390;

const logo = readFileSync(`${PUBLIC}favicon.svg`, 'utf8');

/**
 * The logo as a PNG of `size` pixels a side. `fill` is how much of the side the logo takes, and
 * `ground` the colour behind it: none leaves the picture see-through around the logo.
 */
async function icon(browser: Browser, size: number, fill = 1, ground: string | null = null): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const side = Math.round(size * fill);
  await page.setContent(
    `<style>html,body{margin:0;height:100%;background:${ground ?? 'transparent'}}
     body{display:grid;place-items:center}svg{display:block;width:${side}px;height:${side}px}</style>${logo}`,
  );
  const png = await page.screenshot({ omitBackground: ground === null });
  await page.close();
  return png;
}

/** An .ico file holding PNG pictures, smallest first. */
function ico(pictures: { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * pictures.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let at = head.length;
  pictures.forEach(({ size, png }, k) => {
    const entry = 6 + 16 * k;
    head.writeUInt8(size, entry);
    head.writeUInt8(size, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pictures.map((p) => p.png)]);
}

/** A saved game that has seen the first lesson and holds the menu's pit still. */
const SAVED = { drafts: {}, versions: {}, progress: {}, tutorialSeen: true, prefs: { backdrop: 'still' } };

/** How the main menu is laid out for the preview: the name, a line under it, and the pit at full strength. */
const PREVIEW_CSS = `
  .home-corner, .home-menu, .home-foot { display: none !important; }
  .home { padding: 0 0 0 76px !important; overflow: hidden !important; grid-template-rows: minmax(0, 1fr) !important; }
  .home-body { grid-template-columns: 540px !important; padding: 0 !important; }
  .home-title { font-size: 98px !important; }
  .home-line { margin-top: 22px !important; color: var(--ink) !important; font-size: 30px !important; line-height: 1.25 !important; }
  .og-logo { display: block; width: 78px; height: 78px; margin: 0 0 30px -3px; }
  .og-fine { margin: 26px 0 0; color: var(--muted); font-size: 21px; }
  .backdrop { top: 0 !important; bottom: 0 !important; left: 636px !important; }
  .bd-bar, .bd-stage { opacity: 0.95 !important; }
  *, *::before, *::after { animation: none !important; transition: none !important; }
`;

async function preview(browser: Browser, url: string): Promise<Buffer> {
  const page = await browser.newPage({
    viewport: { width: PREVIEW.width, height: PREVIEW.height },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  });
  // The saved game is written from an empty page of the same site, before the game has run.
  await page.route('**/__empty', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Empty</title>' }),
  );
  await page.goto(`${url}__empty`);
  await page.evaluate(async (game) => {
    await new Promise<void>((done, fail) => {
      const open = indexedDB.open('keyval-store');
      open.onupgradeneeded = () => open.result.createObjectStore('keyval');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('keyval', 'readwrite');
        tx.objectStore('keyval').put(game, 'tickerbots/v1');
        tx.oncomplete = () => done();
        tx.onerror = () => fail(tx.error);
      };
    });
  }, SAVED);
  await page.goto(url);
  await page.addStyleTag({ content: PREVIEW_CSS });
  await page.evaluate((svg) => {
    const title = document.querySelector('.home-title')!;
    title.insertAdjacentHTML('beforebegin', svg.replace('<svg ', '<svg class="og-logo" '));
    const line = document.querySelector('.home-line')!;
    line.textContent = 'Build a trading bot. Send it into the pit.';
    line.insertAdjacentHTML('afterend', '<p class="og-fine">A game on practice markets. No real money.</p>');
  }, logo);
  // The pit's session is worked out in a worker: wait for its lanes, then for the type to be drawn.
  await page.locator('.backdrop .race-row').first().waitFor({ timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  const png = await page.screenshot();
  await page.close();
  return png;
}

const browser = await chromium.launch();
const server = await createServer({
  root: WEB,
  logLevel: 'error',
  server: { port: PORT, strictPort: false },
});
try {
  writeFileSync(
    `${PUBLIC}favicon.ico`,
    ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, png: await icon(browser, size) })))),
  );
  writeFileSync(`${PUBLIC}apple-touch-icon.png`, await icon(browser, 180, 0.76, FLOOR));
  writeFileSync(`${PUBLIC}icon-192.png`, await icon(browser, 192));
  writeFileSync(`${PUBLIC}icon-512.png`, await icon(browser, 512));
  // A maskable icon may be cut to any shape inside a circle four fifths of its width.
  writeFileSync(`${PUBLIC}icon-maskable-512.png`, await icon(browser, 512, 0.6, FLOOR));

  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error('The dev server gave no address.');
  writeFileSync(`${PUBLIC}${PREVIEW.path.slice(1)}`, await preview(browser, url));
  console.log('Icons and the link-preview picture written to apps/web/public.');
} finally {
  await browser.close();
  await server.close();
}
