/**
 * The game's pages as data (src/pages.ts): every screen has an address, a title and a description that
 * are its own and fit where they are shown, and the files they are served with are all there: the page
 * shell, the "page not found" page, the icons and the link-preview picture.
 */
import { existsSync, readFileSync } from 'node:fs';
import { CAMPAIGN, CRYPTO_CAMPAIGN, LEVELS } from '@tb/content';
import { describe, expect, it } from 'vitest';
import { notFoundHtml } from '../../../scripts/site-pages.ts';
import { headOf, NOT_FOUND, PAGES, PREVIEW, pageAt, pageOf, pagesOf, SITE } from '../src/pages.ts';
import type { Screen } from '../src/store.ts';

const web = (name: string) => new URL(`../${name}`, import.meta.url);
const read = (name: string) => readFileSync(web(name), 'utf8');

/** The width and height a PNG says it has. */
function pngSize(file: Buffer): [number, number] {
  expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
  return [file.readUInt32BE(16), file.readUInt32BE(20)];
}

const SCREENS: Screen[] = ['home', 'academy', 'workshop', 'arena', 'live', 'ladder'];
const COUNT = [
  'No',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
];

describe('the pages', () => {
  it('give every screen an address', () => {
    for (const screen of SCREENS) expect(pageOf(screen, null), screen).not.toBeNull();
    expect(pageOf('home', null)!.path).toBe('/');
    expect(pageOf('home', 'tutorial')!.path).toBe('/tutorial');
    expect(pageOf('home', 'campaign')!.path).toBe('/campaign');
    // A list beside the menu matters on the menu only.
    expect(pageOf('workshop', 'campaign')!.path).toBe('/workshop');
  });

  it('have addresses, titles and descriptions of their own', () => {
    for (const key of ['path', 'title', 'description'] as const) {
      const all = [...PAGES.map((p) => p[key]), ...(key === 'path' ? [] : [NOT_FOUND[key]])];
      expect(new Set(all).size, key).toBe(all.length);
    }
    for (const page of PAGES) {
      expect(page.path, page.path).toMatch(/^\/([a-z]+(-[a-z]+)*)?$/);
      // A search result shows about 60 characters of a title and 160 of a description.
      expect(page.title.length, page.title).toBeLessThanOrEqual(60);
      expect(page.title, page.title).toContain(SITE);
      expect(page.description.length, page.path).toBeGreaterThanOrEqual(70);
      expect(page.description.length, page.path).toBeLessThanOrEqual(160);
      expect(page.description, page.path).toMatch(/^[A-Z].*\.$/);
    }
    expect(NOT_FOUND.title).toContain(SITE);
  });

  it('say how many levels each campaign has', () => {
    const stocks = CAMPAIGN.reduce((n, ch) => n + ch.levels.length, 0);
    const crypto = CRYPTO_CAMPAIGN.reduce((n, ch) => n + ch.levels.length, 0);
    expect(stocks + crypto).toBe(LEVELS.length);
    const about = pageAt('/campaign')!.description;
    expect(about).toContain(`${COUNT[stocks]} levels on stock markets`);
    expect(about).toContain(`${COUNT[crypto]!.toLowerCase()} on coin markets`);
  });

  it('are found by address, with or without a slash at the end', () => {
    expect(pageAt('/')!.screen).toBe('home');
    expect(pageAt('/academy')!.screen).toBe('academy');
    expect(pageAt('/academy/')!.screen).toBe('academy');
    expect(pageAt('/pit')!.screen).toBe('arena');
    expect(pageAt('/Academy')).toBeNull();
    expect(pageAt('/academy/a01')).toBeNull();
    expect(pageAt('/index.html')).toBeNull();
    expect(pageAt('')!.path).toBe('/');
  });

  it('leave out of the hosted build what needs the game server', () => {
    const hosted = pagesOf(true);
    expect(pageAt('/test-arena')!.screen).toBe('live');
    expect(pageAt('/test-arena', hosted)).toBeNull();
    expect(pageOf('live', null, hosted)).toBeNull();
    expect(hosted.length).toBe(PAGES.length - 1);
    expect(pagesOf(false)).toBe(PAGES);
  });
});

describe('a page’s head', () => {
  it('says the page’s title and description, for a reader and for a link preview', () => {
    const page = pageAt('/competitive')!;
    const head = headOf(page, 'https://example.com');
    expect(head).toContain(`<title>${page.title}</title>`);
    expect(head).toContain(`<meta name="description" content="${page.description}" />`);
    expect(head).toContain('<link rel="canonical" href="https://example.com/competitive" />');
    expect(head).toContain('<meta property="og:url" content="https://example.com/competitive" />');
    expect(head).toContain(`<meta property="og:title" content="${page.title}" />`);
    expect(head).toContain(`<meta property="og:description" content="${page.description}" />`);
    expect(head).toContain('<meta property="og:image" content="https://example.com/og.png" />');
    expect(head).toContain('<meta name="twitter:card" content="summary_large_image" />');
    // With no address to be served from, the addresses start at the root.
    expect(headOf(page, '')).toContain('<meta property="og:image" content="/og.png" />');
  });

  it('keeps what a title says from being read as tags', () => {
    const head = headOf({ ...pageAt('/')!, title: 'A & B <i> "c"', description: 'x' }, '');
    expect(head).toContain('<title>A &amp; B &lt;i&gt; &quot;c&quot;</title>');
    expect(head).toContain('content="A &amp; B &lt;i&gt; &quot;c&quot;"');
  });
});

describe('the files the pages are served with', () => {
  const index = read('index.html');
  const notFound = read('404.html');

  it('leave the page’s own tags to be put in', () => {
    expect(index).toContain('<!-- page -->');
    expect(index).not.toMatch(/<title>|name="description"|property="og:/);
    expect(notFound).toContain('<!-- page -->');
    expect(notFound).toContain('<!-- pages -->');
    expect(notFound).not.toMatch(/<title>|<script/);
  });

  it('link only to icons that are there', () => {
    for (const html of [index, notFound]) {
      const links = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="\/([^"]+)"/g)];
      expect(links.length).toBeGreaterThanOrEqual(3);
      for (const [, file] of links) expect(existsSync(web(`public/${file}`)), file).toBe(true);
    }
    expect(index).toContain('<link rel="manifest" href="/site.webmanifest" />');
  });

  it('have an icon of every size they say', () => {
    const ico = readFileSync(web('public/favicon.ico'));
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, k) => ico.readUInt8(6 + 16 * k));
    expect(sizes).toEqual([16, 32, 48]);
    expect(pngSize(readFileSync(web('public/apple-touch-icon.png')))).toEqual([180, 180]);

    const manifest = JSON.parse(read('public/site.webmanifest')) as {
      name: string;
      icons: { src: string; sizes: string; purpose?: string }[];
    };
    expect(manifest.name).toBe(SITE);
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      const [w, h] = pngSize(readFileSync(web(`public${icon.src}`)));
      expect(`${w}x${h}`, icon.src).toBe(icon.sizes);
    }
  });

  it('draw the icon from the logo the game shows', () => {
    const paths = (text: string) => [...text.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    const logo = paths(read('public/favicon.svg'));
    expect(logo).toHaveLength(2);
    for (const d of logo) {
      expect(read('src/App.tsx')).toContain(d);
      expect(notFound).toContain(d);
    }
  });

  it('have the link-preview picture, at the size the tags say', () => {
    const [w, h] = pngSize(readFileSync(web(`public${PREVIEW.path}`)));
    expect([w, h]).toEqual([PREVIEW.width, PREVIEW.height]);
    // The size most previews are cut to: about 1.91 to 1.
    expect(w / h).toBeCloseTo(1.91, 1);
  });
});

describe('the "page not found" page', () => {
  it('says what it is and lists the main menu’s pages of the build', () => {
    const html = notFoundHtml(read('404.html'), pagesOf(true));
    expect(html).toContain(`<title>${NOT_FOUND.title}</title>`);
    expect(html).toContain('<meta name="robots" content="noindex" />');
    const hrefs = [...html.matchAll(/<a class="home-item" href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(['/tutorial', '/campaign', '/competitive', '/academy']);
    // Locally the Test arena is a page too.
    expect(notFoundHtml(read('404.html'), PAGES)).toContain('href="/test-arena"');
    // Each is described by the first sentence of its description.
    expect(html).toContain('<span class="home-note">Ranked matches between players’ bots.</span>');
    expect(html).not.toMatch(/<!-- pages? -->/);
  });

  it('is what the host answers an unknown address with', () => {
    expect(readFileSync(new URL('../../../wrangler.jsonc', import.meta.url), 'utf8')).toContain(
      '"not_found_handling": "404-page"',
    );
  });
});
