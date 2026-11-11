/**
 * The game's pages as files: a Vite plugin for the web client.
 *
 * The game is one program, and every page of it (apps/web/src/pages.ts) has an address. A reader that
 * does not run the program, a search engine or a link preview, sees only the file an address answers
 * with, so each address gets the page's own title, description and preview tags:
 *
 *   - On the dev server, index.html is answered with the tags of the address that was asked for.
 *   - A build writes index.html for the front page and a copy for each other page ("academy.html"
 *     answers /academy), each with its own tags.
 *
 * An address with no page is answered with 404.html and the status 404. The host does that for a
 * build (wrangler.jsonc); here the dev server does the same, so both behave alike.
 *
 * The two files say where the words go with comments: "<!-- page -->" for a page's tags, and in
 * 404.html "<!-- pages -->" for the list of pages to go to instead.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { headOf, NOT_FOUND, type Page, pageAt, pagesOf } from '../apps/web/src/pages.ts';

const HEAD = '<!-- page -->';
const LIST = '<!-- pages -->';

const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The first words of a title: the page's own name. */
const nameOf = (page: Page): string => page.title.split(' | ')[0]!;

/** The first sentence of a description: what a page is, in a line. */
const lineOf = (page: Page): string => page.description.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? page.description;

/**
 * 404.html with its words in: its own title, and the pages a visitor can go to instead. They are the
 * main menu's entries, in its order: the front page is the page's main button, and the workshop and
 * the pit are reached from a level.
 */
export function notFoundHtml(html: string, pages: Page[]): string {
  const head = [
    `<title>${esc(NOT_FOUND.title)}</title>`,
    `<meta name="description" content="${esc(NOT_FOUND.description)}" />`,
    '<meta name="robots" content="noindex" />',
  ].join('\n    ');
  const list = pages
    .filter((p) => p.path !== '/' && p.screen !== 'workshop' && p.screen !== 'arena')
    .map(
      (p) =>
        `<a class="home-item" href="${p.path}"><span class="home-label">${esc(nameOf(p))}</span><span class="home-note">${esc(lineOf(p))}</span></a>`,
    )
    .join('\n          ');
  return html.replace(HEAD, head).replace(LIST, list);
}

export interface SiteOptions {
  /** The hosted build, which leaves out the pages that need the game server (apps/web/src/hosted.ts). */
  hosted: boolean;
  /** The address the build is served from, such as "https://example.com": link previews need it whole. */
  site: string;
}

export function sitePages({ hosted, site }: SiteOptions): Plugin {
  const pages = pagesOf(hosted);
  const front = pages[0]!;
  let root = '';
  /** The built index.html, before any page's tags are put in. */
  let built: string | null = null;

  return {
    name: 'tickerbots:pages',
    configResolved(config) {
      root = config.root;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (html.includes(LIST)) return notFoundHtml(html, pages);
        if (!html.includes(HEAD)) return html;
        if (!ctx.server) {
          built = html;
          return html.replace(HEAD, headOf(front, site));
        }
        const { pathname } = new URL(ctx.originalUrl ?? '/', 'http://localhost');
        return html.replace(HEAD, headOf(pageAt(pathname, pages) ?? front, site));
      },
    },
    writeBundle(options) {
      if (!built || !options.dir) return;
      for (const page of pages) {
        if (page === front) continue;
        writeFileSync(
          join(options.dir, `${page.path.slice(1)}.html`),
          built.replace(HEAD, headOf(page, site)),
        );
      }
    },
    configureServer(server) {
      // After the dev server's own handlers: by now an address that is not a file has been turned
      // into a request for index.html. One that is not a page gets 404.html instead.
      return () => {
        server.middlewares.use((req, res, next) => {
          const asked = new URL(req.originalUrl ?? '/', 'http://localhost').pathname;
          if (req.url !== '/index.html' || asked === '/index.html' || pageAt(asked, pages)) return next();
          server
            .transformIndexHtml('/404.html', readFileSync(join(root, '404.html'), 'utf8'), req.originalUrl)
            .then((html) => {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache');
              res.end(html);
            }, next);
        });
      };
    },
  };
}
