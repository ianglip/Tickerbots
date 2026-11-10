import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, strFromU8, strToU8 } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AlpacaHttp,
  AlpacaHttpError,
  type FetchLike,
  type Priority,
  type RequestInitLike,
  TokenBucket,
} from '../src/alpaca/http.ts';
import {
  compareNews,
  fetchNews,
  fetchNewsDays,
  fetchNewsPage,
  NEWS_BODY_MAX,
  type NewsQuery,
  normNews,
  plainText,
  type RawNews,
} from '../src/alpaca/news.ts';
import { FakeClock } from '../src/clock.ts';
import {
  buildNewsDay,
  countNews,
  decodeNewsDay,
  encodeNewsDay,
  listNewsDays,
  type NewsDay,
  type NewsRecord,
  newsInSession,
  newsPath,
  newsTick,
  newsWindow,
  readNewsDay,
  writeNewsDay,
} from '../src/news.ts';
import { sessionFor } from '../src/session.ts';
import { jsonResponse, tempDir } from './helpers.ts';

const ch = (code: number) => String.fromCodePoint(code);
const NBSP = ch(0xa0);
const SOFT_HYPHEN = ch(0xad);
const ZERO_WIDTH_SPACE = ch(0x200b);
const BYTE_ORDER_MARK = ch(0xfeff);
const EN_DASH = ch(0x2013);
const EM_DASH = ch(0x2014);
const ELLIPSIS = ch(0x2026);
const EURO = ch(0x20ac);
const REPLACEMENT = ch(0xfffd);
const GRIN = ch(0x1f600);

const NEWS_URL = 'https://data.alpaca.markets/v1beta1/news';

interface Call {
  url: URL;
  init: RequestInitLike;
}

function article(id: number, created: string, over: Partial<RawNews> = {}): RawNews {
  return {
    id,
    headline: `Headline ${id}`,
    author: 'A. Writer',
    created_at: created,
    updated_at: created,
    summary: `Summary ${id}`,
    content: `<p>Body ${id}</p>`,
    url: `https://example.com/news/${id}`,
    images: [],
    symbols: ['SPY'],
    source: 'testwire',
    ...over,
  };
}

/**
 * A stand-in for the endpoint. Like the real one it filters `start`/`end`
 * (both inclusive) and sorts on the time an article was last edited, and it
 * hands out pages through `next_page_token`.
 */
function newsServer(articles: RawNews[]): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const updated = (a: RawNews) => Date.parse(a.updated_at ?? '');
  const fetch: FetchLike = async (href, init) => {
    const url = new URL(href);
    calls.push({ url, init });
    if (url.origin + url.pathname !== NEWS_URL) return jsonResponse({ message: 'not found' }, 404);
    const q = url.searchParams;
    const wanted = (q.get('symbols') ?? '').split(',').filter(Boolean);
    const start = Date.parse(q.get('start') ?? '1970-01-01T00:00:00Z');
    const end = Date.parse(q.get('end') ?? '2100-01-01T00:00:00Z');
    const limit = Number(q.get('limit') ?? 10);
    const withContent = q.get('include_content') === 'true';
    const hits = articles
      .filter((a) => {
        const tagged = wanted.length === 0 || (a.symbols ?? []).some((s) => wanted.includes(s));
        return tagged && updated(a) >= start && updated(a) <= end;
      })
      .sort((a, b) => updated(a) - updated(b));
    const from = Number((q.get('page_token') ?? 'p0').slice(1));
    const news = hits.slice(from, from + limit).map((a) => (withContent ? a : { ...a, content: '' }));
    return jsonResponse({ news, next_page_token: from + limit < hits.length ? `p${from + limit}` : null });
  };
  return { fetch, calls };
}

/** Serves the given bodies one after another, whatever is asked. */
function scripted(...bodies: unknown[]): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (href, init) => {
    calls.push({ url: new URL(href), init });
    return jsonResponse(bodies[Math.min(calls.length, bodies.length) - 1]);
  };
  return { fetch, calls };
}

class SpyBucket extends TokenBucket {
  readonly seen: Priority[] = [];

  override acquire(priority: Priority = 'backfill'): Promise<void> {
    this.seen.push(priority);
    return super.acquire(priority);
  }
}

function client(fetch: FetchLike): { http: AlpacaHttp; bucket: SpyBucket } {
  const clock = new FakeClock();
  const bucket = new SpyBucket({ clock, capacity: 1_000 });
  const http = new AlpacaHttp({ keyId: 'test-key', secretKey: 'test-secret', fetch, clock, bucket });
  return { http, bucket };
}

const QUERY: NewsQuery = {
  symbols: ['SPY', 'AAPL'],
  start: '2026-11-02T00:00:00Z',
  end: '2026-11-03T00:00:00Z',
};

describe('plainText', () => {
  it('drops the tags and keeps the words', () => {
    expect(
      plainText('<p>Hello <b>world</b>, <a href="https://example.com/x?a=1&amp;b=2">read on</a>.</p>'),
    ).toBe('Hello world, read on.');
    expect(plainText('no markup at all')).toBe('no markup at all');
    expect(plainText('')).toBe('');
  });

  it('ends the line at block elements and line breaks', () => {
    expect(plainText('<p>One</p><p>Two<br>Three<br/>Four</p><ul><li>A</li><li>B</li></ul><H2>End</H2>')).toBe(
      'One\nTwo\nThree\nFour\nA\nB\nEnd',
    );
  });

  it('puts a space between table cells and a line between rows', () => {
    const table = '<table><tr><th>Quarter</th><th>Sales</th></tr><tr><td>Q3</td><td>$1.2B</td></tr></table>';
    expect(plainText(table)).toBe('Quarter Sales\nQ3 $1.2B');
  });

  it('drops scripts, styles and comments with everything inside them', () => {
    const html =
      'before<script type="text/javascript">if (a < b) alert("<p>x</p>")</script>' +
      '<style>p { color: red }</style><!-- a <b>comment</b> -->after<SCRIPT>x()</SCRIPT >!';
    expect(plainText(html)).toBe('beforeafter!');
    expect(plainText('text<script>var a = 1;')).toBe('text');
    expect(plainText('text<!-- never closed <p>x</p>')).toBe('text');
  });

  it('decodes named, decimal and hexadecimal entities', () => {
    expect(
      plainText('Tom &amp; Jerry &lt;3 &quot;x&quot; &#39;y&#39; &#x2014; &euro;5&nbsp;m &hellip; &#128512;'),
    ).toBe(`Tom & Jerry <3 "x" 'y' ${EM_DASH} ${EURO}5 m ${ELLIPSIS} ${GRIN}`);
  });

  it('decodes once, so escaped markup stays escaped', () => {
    expect(plainText('&amp;lt;b&amp;gt; &amp;amp; &amp;#39;')).toBe('&lt;b&gt; &amp; &#39;');
  });

  it('leaves alone what is not an entity it knows', () => {
    const text = 'AT&T; R&D; &constructor; &toString; &__proto__; &bogus; &Eacute; a & b &;';
    expect(plainText(text)).toBe(text);
  });

  it('keeps a lone less-than sign', () => {
    const text = 'Shares fell <1% as 3 < 4 and a<b; x <- y, then rose >2%';
    expect(plainText(text)).toBe(text);
    expect(plainText('<<<<')).toBe('<<<<');
  });

  it('turns unusable code points into a space or the replacement character', () => {
    expect(plainText('a&#0;b&#x1f;c&#x85;d')).toBe('a b c d');
    expect(plainText('&#xD800; &#x110000; &#9999999;')).toBe(`${REPLACEMENT} ${REPLACEMENT} ${REPLACEMENT}`);
  });

  it('removes invisible marks and collapses white space', () => {
    expect(
      plainText(`zero${ZERO_WIDTH_SPACE}width soft${SOFT_HYPHEN}hyphen${BYTE_ORDER_MARK} a&#8203;b`),
    ).toBe('zerowidth softhyphen ab');
    expect(plainText(`  a \t b${NBSP}${NBSP}c \r\n\n\n d  `)).toBe('a b c\nd');
  });

  it('cuts long text to the limit and marks the cut', () => {
    const long = `<p>${'word '.repeat(1_000)}</p>`;
    const cut = plainText(long, 2_000);
    expect(cut).toHaveLength(2_000);
    expect(cut.endsWith(`word${ELLIPSIS}`)).toBe(true);
    expect(plainText(long)).toHaveLength(4_999);
    expect(plainText('short', 2_000)).toBe('short');
    expect(plainText('exactly ten', 11)).toBe('exactly ten');
    expect(plainText('exactly ten!', 11)).toBe(`exactly te${ELLIPSIS}`);
    expect(plainText('one two', 5)).toBe(`one${ELLIPSIS}`);
    expect(plainText('anything', 1)).toBe(ELLIPSIS);
    expect(plainText('anything', 0)).toBe('');
  });

  it('never cuts a character in half', () => {
    expect(plainText(`${'a'.repeat(1_998)}${GRIN}tail`, 2_000)).toBe(`${'a'.repeat(1_998)}${ELLIPSIS}`);
    expect(plainText(`${'a'.repeat(1_997)}${GRIN}tail`, 2_000)).toBe(
      `${'a'.repeat(1_997)}${GRIN}${ELLIPSIS}`,
    );
  });

  it('stops reading a huge document once it has enough', () => {
    const huge = `<div>${'<p>lorem ipsum</p>'.repeat(200_000)}</div>`;
    const cut = plainText(huge, 100);
    expect(cut.length).toBeLessThanOrEqual(100);
    expect(cut.startsWith('lorem ipsum\nlorem ipsum\n')).toBe(true);
    expect(plainText('<a '.repeat(50_000))).toBe('<a '.repeat(50_000).trim());
  });
});

describe('normNews', () => {
  it('normalises a whole article', () => {
    const raw: RawNews = {
      id: 62727214,
      headline: 'Chip makers &amp; AI:\n what&#39;s <i>next</i>',
      author: 'A. Writer',
      created_at: '2026-10-30T05:02:49Z',
      updated_at: '2026-11-02T09:00:25Z',
      summary: '  A short   summary. ',
      content: '<p>First paragraph.</p><p>Second &ndash; paragraph.</p>',
      url: 'https://example.com/news/62727214?utm=x',
      images: [{ size: 'large', url: 'https://example.com/a.png' }],
      symbols: ['NVDA', 'AMD'],
      source: 'testwire',
    };
    const rec = normNews(raw);
    expect(rec).toEqual({
      id: '62727214',
      at: '2026-10-30T05:02:49.000Z',
      updatedAt: '2026-11-02T09:00:25.000Z',
      symbols: ['NVDA', 'AMD'],
      headline: "Chip makers & AI: what's next",
      summary: 'A short summary.',
      body: `First paragraph.\nSecond ${EN_DASH} paragraph.`,
      source: 'testwire',
      url: 'https://example.com/news/62727214?utm=x',
    } satisfies NewsRecord);
    expect(Object.keys(rec!)).toEqual([
      'id',
      'at',
      'updatedAt',
      'symbols',
      'headline',
      'summary',
      'body',
      'source',
      'url',
    ]);
  });

  it('fills what is missing with empty values', () => {
    expect(normNews({ created_at: '2026-11-09T14:33:45Z' })).toEqual({
      id: '2026-11-09T14:33:45.000Z',
      at: '2026-11-09T14:33:45.000Z',
      updatedAt: '2026-11-09T14:33:45.000Z',
      symbols: [],
      headline: '',
      summary: '',
      body: '',
      source: '',
      url: '',
    });
    const nulls = normNews({
      id: null,
      headline: null,
      created_at: '2026-11-09T14:33:45.5-05:00',
      updated_at: null,
      summary: null,
      content: null,
      url: null,
      symbols: null,
      source: null,
    });
    expect(nulls).toMatchObject({ at: '2026-11-09T19:33:45.500Z', symbols: [], body: '', url: '' });
  });

  it('falls back to the edit time, and gives up without any time', () => {
    const rec = normNews({ id: 7, updated_at: '2026-11-09T15:00:00Z' });
    expect(rec).toMatchObject({ at: '2026-11-09T15:00:00.000Z', updatedAt: '2026-11-09T15:00:00.000Z' });
    expect(normNews({ id: 7, created_at: 'yesterday', updated_at: '2026-11-09T15:00:00Z' })?.at).toBe(
      '2026-11-09T15:00:00.000Z',
    );
    expect(normNews({ id: 7, headline: 'No time' })).toBeNull();
    expect(normNews({ id: 7, created_at: 'yesterday', updated_at: '' })).toBeNull();
    expect(normNews({ id: 7, created_at: 1_762_698_825 as never })).toBeNull();
    expect(normNews(null)).toBeNull();
    expect(normNews(undefined)).toBeNull();
    expect(normNews('article' as never)).toBeNull();
  });

  it('makes an id when the vendor sends none', () => {
    const at = '2026-11-09T14:33:45Z';
    expect(normNews({ id: ' abc ', created_at: at })?.id).toBe('abc');
    expect(normNews({ id: '', created_at: at, url: 'https://example.com/a' })?.id).toBe(
      'https://example.com/a',
    );
    expect(normNews({ created_at: at, headline: 'Rates held' })?.id).toBe(
      '2026-11-09T14:33:45.000Z Rates held',
    );
  });

  it('cleans the symbol list', () => {
    const rec = normNews({
      created_at: '2026-11-09T14:33:45Z',
      symbols: [' spy ', 'AAPL', 'aapl', '', 5 as never],
    });
    expect(rec?.symbols).toEqual(['SPY', 'AAPL']);
    expect(normNews({ created_at: '2026-11-09T14:33:45Z', symbols: 'SPY' as never })?.symbols).toEqual([]);
  });

  it('keeps only web links', () => {
    const url = (u: unknown) => normNews({ created_at: '2026-11-09T14:33:45Z', url: u as string })?.url;
    expect(url('https://example.com/a b')).toBe('https://example.com/a%20b');
    expect(url(' HTTP://Example.com/x ')).toBe('http://example.com/x');
    expect(url('javascript:alert(1)')).toBe('');
    expect(url('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(url('/news/1')).toBe('');
    expect(url('https://')).toBe('');
    expect(url(42)).toBe('');
  });

  it('cuts the body to 2,000 characters and leaves the summary whole', () => {
    const words = 'word '.repeat(1_000);
    const rec = normNews({ created_at: '2026-11-09T14:33:45Z', summary: words, content: `<p>${words}</p>` });
    expect(NEWS_BODY_MAX).toBe(2_000);
    expect(rec?.body).toHaveLength(2_000);
    expect(rec?.body.endsWith(ELLIPSIS)).toBe(true);
    expect(rec?.summary).toHaveLength(4_999);
  });
});

describe('fetchNews', () => {
  it('asks for one page with the documented parameters', async () => {
    const { fetch, calls } = newsServer([article(1, '2026-11-02T15:00:00Z')]);
    const { http } = client(fetch);
    const page = await fetchNewsPage(http, QUERY);
    expect(page.next).toBeNull();
    expect(page.items.map((a) => a.id)).toEqual([1]);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url.origin + url.pathname).toBe(NEWS_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      symbols: 'SPY,AAPL',
      start: '2026-11-02T00:00:00Z',
      end: '2026-11-03T00:00:00Z',
      limit: '50',
      sort: 'asc',
      include_content: 'true',
    });
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
  });

  it('follows next_page_token to the last page', async () => {
    const articles = [1, 2, 3, 4, 5, 6, 7].map((n) => article(n, `2026-11-02T15:0${n}:00Z`));
    const { fetch, calls } = newsServer(articles);
    const { http } = client(fetch);
    const out = await fetchNews(http, { ...QUERY, limit: 3 });
    expect(out.map((r) => r.id)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(out[0]).toEqual({
      id: '1',
      at: '2026-11-02T15:01:00.000Z',
      updatedAt: '2026-11-02T15:01:00.000Z',
      symbols: ['SPY'],
      headline: 'Headline 1',
      summary: 'Summary 1',
      body: 'Body 1',
      source: 'testwire',
      url: 'https://example.com/news/1',
    });
    expect(calls.map((c) => c.url.searchParams.get('page_token'))).toEqual([null, 'p3', 'p6']);
    for (const c of calls) {
      expect(c.url.origin + c.url.pathname).toBe(NEWS_URL);
      expect(c.url.searchParams.get('limit')).toBe('3');
      expect(c.url.searchParams.get('sort')).toBe('asc');
      expect(c.url.searchParams.get('symbols')).toBe('SPY,AAPL');
      expect(c.init.method).toBe('GET');
    }
  });

  it('orders by first publication, though the endpoint orders by last edit', async () => {
    const { fetch } = newsServer([
      article(1, '2026-11-02T15:00:00Z', { updated_at: '2026-11-02T18:00:00Z' }),
      article(2, '2026-11-02T16:00:00Z'),
      article(3, '2026-11-02T17:00:00Z'),
    ]);
    const { http } = client(fetch);
    const page = await fetchNewsPage(http, QUERY);
    expect(page.items.map((a) => a.id)).toEqual([2, 3, 1]);
    const out = await fetchNews(http, { ...QUERY, limit: 2 });
    expect(out.map((r) => r.id)).toEqual(['1', '2', '3']);
    expect(out[0]).toMatchObject({ at: '2026-11-02T15:00:00.000Z', updatedAt: '2026-11-02T18:00:00.000Z' });
  });

  it('keeps one record of an article that was edited while the pages were read', async () => {
    const { fetch, calls } = scripted(
      {
        news: [
          article(1, '2026-11-02T15:00:00Z', { headline: 'First words' }),
          article(2, '2026-11-02T15:05:00Z'),
        ],
        next_page_token: 'b',
      },
      {
        news: [
          article(1, '2026-11-02T15:00:00Z', {
            headline: 'Second words',
            updated_at: '2026-11-02T15:30:00Z',
          }),
        ],
        next_page_token: null,
      },
    );
    const { http } = client(fetch);
    const out = await fetchNews(http, QUERY);
    expect(calls).toHaveLength(2);
    expect(out.map((r) => [r.id, r.headline, r.updatedAt])).toEqual([
      ['1', 'Second words', '2026-11-02T15:30:00.000Z'],
      ['2', 'Headline 2', '2026-11-02T15:05:00.000Z'],
    ]);
  });

  it('sorts articles of the same instant by id, as numbers', () => {
    const at = '2026-11-02T15:00:00.000Z';
    const rec = (id: string, t = at) => normNews({ id, created_at: t })!;
    const sorted = [rec('10'), rec('9'), rec('100', '2026-11-02T14:00:00Z'), rec('8')].sort(compareNews);
    expect(sorted.map((r) => r.id)).toEqual(['100', '8', '9', '10']);
  });

  it('asks for at most 50 a page, and for no text when told so', async () => {
    const { fetch, calls } = newsServer([article(1, '2026-11-02T15:00:00Z')]);
    const { http } = client(fetch);
    const out = await fetchNews(http, { ...QUERY, limit: 500, includeContent: false });
    expect(calls[0]!.url.searchParams.get('limit')).toBe('50');
    expect(calls[0]!.url.searchParams.get('include_content')).toBe('false');
    expect(out[0]).toMatchObject({ id: '1', body: '', summary: 'Summary 1' });
  });

  it('asks for every symbol when the list is empty', async () => {
    const { fetch, calls } = newsServer([
      article(1, '2026-11-02T15:00:00Z', { symbols: ['XOM'] }),
      article(2, '2026-11-02T16:00:00Z', { symbols: ['SPY', 'QQQ'] }),
    ]);
    const { http } = client(fetch);
    expect((await fetchNews(http, { ...QUERY, symbols: [] })).map((r) => r.id)).toEqual(['1', '2']);
    expect(calls[0]!.url.searchParams.has('symbols')).toBe(false);
    expect((await fetchNews(http, QUERY)).map((r) => r.id)).toEqual(['2']);
  });

  it('queues as backfill unless given another priority', async () => {
    const { fetch } = newsServer([article(1, '2026-11-02T15:00:00Z')]);
    const { http, bucket } = client(fetch);
    await fetchNews(http, QUERY);
    await fetchNews(http, QUERY, 'live');
    await fetchNewsPage(http, QUERY);
    await fetchNewsPage(http, { ...QUERY, priority: 'finalize' });
    expect(bucket.seen).toEqual(['backfill', 'live', 'backfill', 'finalize']);
  });

  it('refuses a bad symbol or page size before any network I/O', async () => {
    const { fetch, calls } = newsServer([]);
    const { http } = client(fetch);
    await expect(fetchNews(http, { ...QUERY, symbols: ['SPY', 'spy&x=1'] })).rejects.toThrow(/bad symbol/);
    await expect(fetchNews(http, { ...QUERY, symbols: ['SPY,../orders'] })).rejects.toThrow(/bad symbol/);
    await expect(fetchNews(http, { ...QUERY, limit: 0 })).rejects.toThrow(/page size/);
    await expect(fetchNews(http, { ...QUERY, limit: 2.5 })).rejects.toThrow(/page size/);
    expect(calls).toHaveLength(0);
  });

  it('stops when the caller aborts', async () => {
    const { fetch, calls } = newsServer([article(1, '2026-11-02T15:00:00Z')]);
    const { http } = client(fetch);
    const gone = AbortSignal.abort(new Error('caller left'));
    await expect(fetchNews(http, { ...QUERY, signal: gone })).rejects.toThrow('caller left');
    expect(calls).toHaveLength(0);
  });

  it('reports a plan without news as an HTTP error', async () => {
    const calls: string[] = [];
    const { http } = client(async (href) => {
      calls.push(href);
      return jsonResponse({ message: 'subscription does not permit querying news' }, 403);
    });
    const err = await fetchNews(http, QUERY).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AlpacaHttpError);
    expect(err).toMatchObject({ status: 403, path: '/v1beta1/news' });
    expect(calls).toHaveLength(1);
  });

  it('reads an empty or malformed answer as no news', async () => {
    for (const body of [null, {}, { news: null }, { news: 'none' }, { news: [], next_page_token: '' }]) {
      const { fetch, calls } = scripted(body);
      const { http } = client(fetch);
      expect(await fetchNews(http, QUERY)).toEqual([]);
      expect(calls).toHaveLength(1);
    }
  });

  it('drops what it cannot place in time', async () => {
    const { fetch } = scripted({
      news: [article(1, 'not a time', { updated_at: null }), null, 'x', article(2, '2026-11-02T15:00:00Z')],
    });
    const { http } = client(fetch);
    expect((await fetchNews(http, QUERY)).map((r) => r.id)).toEqual(['2']);
  });
});

describe('news ticks', () => {
  it('counts 5-second ticks from 09:30 New York time on both sides of a clock change', () => {
    // 2026-11-01: clocks go back. Friday opens at 13:30 UTC, Monday at 14:30 UTC.
    expect(newsTick('2026-10-30', '2026-10-30T13:30:00Z')).toBe(0);
    expect(newsTick('2026-10-30', '2026-10-30T14:30:00Z')).toBe(720);
    expect(newsTick('2026-11-02', '2026-11-02T14:30:00Z')).toBe(0);
    expect(newsTick('2026-11-02', '2026-11-02T13:30:00Z')).toBe(-720);
    // 2026-03-08: clocks go forward.
    expect(newsTick('2026-03-06', '2026-03-06T14:30:00Z')).toBe(0);
    expect(newsTick('2026-03-09', '2026-03-09T13:30:00Z')).toBe(0);
    expect(newsTick('2026-03-09', '2026-03-09T14:30:00Z')).toBe(720);
  });

  it('floors within a tick, before the open as well', () => {
    expect(newsTick('2026-11-02', '2026-11-02T14:30:04.999Z')).toBe(0);
    expect(newsTick('2026-11-02', '2026-11-02T14:30:05Z')).toBe(1);
    expect(newsTick('2026-11-02', '2026-11-02T14:29:59.999Z')).toBe(-1);
    expect(newsTick('2026-11-02', '2026-11-02T14:29:55Z')).toBe(-1);
    expect(newsTick('2026-11-02', '2026-11-02T14:29:54.999Z')).toBe(-2);
    expect(newsTick('2026-11-02', '2026-11-02T09:30:00-05:00')).toBe(0);
    expect(newsTick('2026-11-02', Date.parse('2026-11-02T14:31:00Z'))).toBe(12);
  });

  it('runs past the last session tick after the close', () => {
    const day = sessionFor('2026-11-02');
    expect(day.sessionTicks).toBe(4_680);
    expect(newsTick('2026-11-02', '2026-11-02T20:59:55Z')).toBe(4_679);
    expect(newsTick('2026-11-02', '2026-11-02T21:00:00Z')).toBe(4_680);
    // Saturday's news, counted from Friday's open and from Monday's.
    expect(newsTick('2026-10-30', '2026-10-31T12:00:00Z')).toBe(16_200);
    expect(newsTick('2026-11-02', '2026-10-31T12:00:00Z')).toBe(-36_360);
  });

  it('knows an early close ends the session at 13:00', () => {
    const early = sessionFor('2026-11-27', '09:30', '13:00');
    expect(early.sessionTicks).toBe(2_520);
    expect(newsTick('2026-11-27', '2026-11-27T17:59:55Z')).toBe(2_519);
    expect(newsTick('2026-11-27', '2026-11-27T18:00:00Z')).toBe(2_520);
    const day = buildNewsDay({
      date: '2026-11-27',
      symbols: ['SPY'],
      fetchedAt: '2026-11-28T00:00:00Z',
      records: [
        normNews(article(1, '2026-11-27T14:29:59Z'))!,
        normNews(article(2, '2026-11-27T14:30:00Z'))!,
        normNews(article(3, '2026-11-27T17:59:59Z'))!,
        normNews(article(4, '2026-11-27T18:00:00Z'))!,
        normNews(article(5, '2026-11-27T20:30:00Z'))!,
      ],
    });
    expect(day.items.map((n) => n.tick)).toEqual([-1, 0, 2_519, 2_520, 4_320]);
    expect(newsInSession(day, early.sessionTicks).map((n) => n.id)).toEqual(['2', '3']);
    expect(countNews(day, early.sessionTicks)).toEqual({ before: 1, during: 2, after: 2 });
    // The same afternoon would be inside a full session.
    expect(countNews(day, 4_680)).toEqual({ before: 1, during: 4, after: 0 });
  });

  it('refuses a time or a date it cannot read', () => {
    expect(() => newsTick('2026-11-02', 'soon')).toThrow(/bad news time/);
    expect(() => newsTick('2026-11-02', Number.NaN)).toThrow(/bad news time/);
    expect(() => newsTick('11/02/2026', '2026-11-02T14:30:00Z')).toThrow(/bad date/);
  });
});

describe('buildNewsDay', () => {
  const friday = sessionFor('2026-10-30');
  const monday = sessionFor('2026-11-02');
  const tuesday = sessionFor('2026-11-03');
  const rec = (id: number, at: string, over: Partial<RawNews> = {}) => normNews(article(id, at, over))!;

  it('gives a day the stretch from the close before it to the open after it', () => {
    expect(newsWindow(monday, friday, tuesday)).toEqual({
      startMs: Date.parse('2026-10-30T20:00:00Z'),
      endMs: Date.parse('2026-11-03T14:30:00Z'),
    });
    // Without neighbours: midnight to midnight, New York time.
    expect(newsWindow(monday, null, null)).toEqual({
      startMs: Date.parse('2026-11-02T05:00:00Z'),
      endMs: Date.parse('2026-11-03T05:00:00Z'),
    });
    expect(newsWindow(friday, null, monday)).toEqual({
      startMs: Date.parse('2026-10-30T04:00:00Z'),
      endMs: Date.parse('2026-11-02T14:30:00Z'),
    });
  });

  it('keeps what was first published inside the window, start included, end excluded', () => {
    const w = newsWindow(monday, friday, tuesday);
    const day = buildNewsDay({
      date: '2026-11-02',
      symbols: ['SPY', 'AAPL'],
      fetchedAt: Date.parse('2026-11-04T12:00:00Z'),
      ...w,
      records: [
        rec(1, '2026-10-30T19:59:59.999Z'),
        rec(2, '2026-10-30T20:00:00Z'),
        rec(3, '2026-11-02T15:00:00Z', { updated_at: '2026-11-05T10:00:00Z' }),
        rec(4, '2026-11-03T14:29:59.999Z'),
        rec(5, '2026-11-03T14:30:00Z'),
      ],
    });
    expect(day).toMatchObject({
      date: '2026-11-02',
      symbols: ['SPY', 'AAPL'],
      fetchedAt: '2026-11-04T12:00:00.000Z',
    });
    expect(day.items.map((n) => [n.id, n.tick])).toEqual([
      ['2', -47_880],
      ['3', 360],
      ['4', 17_279],
    ]);
    expect(day.items[1]).toMatchObject({
      at: '2026-11-02T15:00:00.000Z',
      updatedAt: '2026-11-05T10:00:00.000Z',
    });
  });

  it('sorts by time then id, keeps the last copy of a repeat and fixes the key order', () => {
    const records = [
      rec(10, '2026-11-02T15:00:00Z'),
      rec(9, '2026-11-02T15:00:00Z'),
      rec(3, '2026-11-02T16:00:00Z', { headline: 'Old' }),
      rec(7, '2026-11-02T14:00:00Z'),
      rec(3, '2026-11-02T16:00:00Z', { headline: 'New' }),
    ];
    const day = buildNewsDay({
      date: '2026-11-02',
      symbols: ['SPY'],
      fetchedAt: '2026-11-03T00:00:00Z',
      records,
    });
    expect(day.items.map((n) => n.id)).toEqual(['7', '9', '10', '3']);
    expect(day.items[3]!.headline).toBe('New');
    expect(Object.keys(day)).toEqual(['date', 'symbols', 'fetchedAt', 'items']);
    expect(Object.keys(day.items[0]!)).toEqual([
      'id',
      'at',
      'updatedAt',
      'symbols',
      'headline',
      'summary',
      'body',
      'source',
      'url',
      'tick',
    ]);
    // The day owns its arrays.
    day.items[0]!.symbols.push('QQQ');
    expect(records[3]!.symbols).toEqual(['SPY']);
  });

  it('accepts any iterable and no records at all', () => {
    const none = buildNewsDay({
      date: '2026-11-02',
      symbols: [],
      fetchedAt: 0,
      records: new Set<NewsRecord>(),
    });
    expect(none).toEqual({
      date: '2026-11-02',
      symbols: [],
      fetchedAt: '1970-01-01T00:00:00.000Z',
      items: [],
    });
    expect(countNews(none, 4_680)).toEqual({ before: 0, during: 0, after: 0 });
  });

  it('refuses a bad date, fetch time or record time', () => {
    const base = { symbols: ['SPY'], fetchedAt: '2026-11-03T00:00:00Z', records: [] as NewsRecord[] };
    expect(() => buildNewsDay({ ...base, date: '2026-11-2' })).toThrow(/bad date/);
    expect(() => buildNewsDay({ ...base, date: '2026-11-02', fetchedAt: 'later' })).toThrow(/bad fetchedAt/);
    const broken = { ...rec(1, '2026-11-02T15:00:00Z'), at: 'noon' };
    expect(() => buildNewsDay({ ...base, date: '2026-11-02', records: [broken] })).toThrow(/bad time/);
  });
});

describe('fetchNewsDays', () => {
  const calendar = [
    '2026-10-27',
    '2026-10-28',
    '2026-10-29',
    '2026-10-30',
    '2026-11-02',
    '2026-11-03',
    '2026-11-04',
  ].map((d) => sessionFor(d));
  const on = (date: string) => calendar.find((s) => s.date === date)!;
  const articles = [
    article(1, '2026-10-30T15:00:00Z'),
    // The weekend belongs to Friday (after the close) and to Monday (before the open).
    article(2, '2026-10-31T12:00:00Z'),
    article(3, '2026-11-02T14:30:00Z'),
    article(4, '2026-11-02T22:00:00Z'),
    // Edited three days on: only a sweep that reads past the day finds it.
    article(5, '2026-11-02T15:00:00Z', { updated_at: '2026-11-05T10:00:00Z', headline: 'Rewritten' }),
    // Edited later than the sweep reads: missed.
    article(6, '2026-11-02T16:00:00Z', { updated_at: '2026-11-20T00:00:00Z' }),
    // Published before the first day, edited inside it: not that day's news.
    article(7, '2026-10-28T12:00:00Z', { updated_at: '2026-10-30T15:30:00Z' }),
    article(8, '2026-11-02T15:00:00Z', { symbols: ['XOM'] }),
  ];
  const nowMs = Date.parse('2026-11-30T00:00:00Z');

  async function collect(gen: AsyncGenerator<{ day: NewsDay; complete: boolean }>) {
    const out: Array<{ day: NewsDay; complete: boolean }> = [];
    for await (const d of gen) out.push(d);
    return out;
  }

  it('reads touching days in one sweep and places each article on its day', async () => {
    const { fetch, calls } = newsServer(articles);
    const { http } = client(fetch);
    const sessions = [on('2026-11-03'), on('2026-10-30'), on('2026-11-02'), on('2026-11-02')];
    const days = await collect(fetchNewsDays(http, { sessions, calendar, symbols: ['SPY', 'AAPL'], nowMs }));
    expect(calls).toHaveLength(1);
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toMatchObject({
      symbols: 'SPY,AAPL',
      start: '2026-10-29T20:00:00.000Z',
      end: '2026-11-11T14:30:00.000Z',
      include_content: 'true',
    });
    expect(days.map((d) => [d.day.date, d.complete, d.day.items.map((n) => [n.id, n.tick])])).toEqual([
      [
        '2026-10-30',
        true,
        [
          ['1', 1_080],
          ['2', 16_200],
        ],
      ],
      [
        '2026-11-02',
        true,
        [
          ['2', -36_360],
          ['3', 0],
          ['5', 360],
          ['4', 5_400],
        ],
      ],
      ['2026-11-03', true, [['4', -11_880]]],
    ]);
    const monday = days[1]!.day;
    expect(monday).toMatchObject({ symbols: ['SPY', 'AAPL'], fetchedAt: '2026-11-30T00:00:00.000Z' });
    expect(monday.items[2]).toMatchObject({ headline: 'Rewritten', updatedAt: '2026-11-05T10:00:00.000Z' });
    expect(countNews(monday, on('2026-11-02').sessionTicks)).toEqual({ before: 1, during: 2, after: 1 });
  });

  it('reads days that do not touch in sweeps of their own', async () => {
    const { fetch, calls } = newsServer(articles);
    const { http, bucket } = client(fetch);
    const sessions = [on('2026-11-03'), on('2026-10-28')];
    const q = { sessions, calendar, symbols: ['SPY'], nowMs, includeContent: false };
    const days = await collect(fetchNewsDays(http, q, 'finalize'));
    expect(days.map((d) => d.day.date)).toEqual(['2026-10-28', '2026-11-03']);
    expect(calls.map((c) => [c.url.searchParams.get('start'), c.url.searchParams.get('end')])).toEqual([
      ['2026-10-27T20:00:00.000Z', '2026-11-05T13:30:00.000Z'],
      ['2026-11-02T21:00:00.000Z', '2026-11-11T14:30:00.000Z'],
    ]);
    expect(calls.every((c) => c.url.searchParams.get('include_content') === 'false')).toBe(true);
    expect(bucket.seen).toEqual(['finalize', 'finalize']);
    expect(days[0]!.day.items.map((n) => n.id)).toEqual(['7']);
  });

  it('asks for nothing later than now and leaves out a day that has not begun', async () => {
    const { fetch, calls } = newsServer(articles);
    const { http } = client(fetch);
    const now = Date.parse('2026-11-02T16:00:00Z');
    const sessions = [on('2026-11-02'), on('2026-11-03')];
    const days = await collect(fetchNewsDays(http, { sessions, calendar, symbols: ['SPY'], nowMs: now }));
    expect(days.map((d) => [d.day.date, d.complete])).toEqual([['2026-11-02', false]]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.searchParams.get('end')).toBe('2026-11-02T16:00:00.000Z');
    expect(days[0]!.day.items.map((n) => n.id)).toEqual(['2', '3']);
  });

  it('falls back to the calendar day when it does not know the neighbours', async () => {
    const { fetch, calls } = newsServer(articles);
    const { http } = client(fetch);
    const days = await collect(
      fetchNewsDays(http, { sessions: [on('2026-11-02')], calendar: [], symbols: ['SPY'], nowMs }),
    );
    expect(calls[0]!.url.searchParams.get('start')).toBe('2026-11-02T05:00:00.000Z');
    expect(calls[0]!.url.searchParams.get('end')).toBe('2026-11-10T05:00:00.000Z');
    expect(days[0]!.day.items.map((n) => n.id)).toEqual(['3', '5', '4']);
    expect(await collect(fetchNewsDays(http, { sessions: [], calendar, symbols: ['SPY'], nowMs }))).toEqual(
      [],
    );
  });
});

describe('the news archive', () => {
  const dirs: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of dirs.splice(0)) cleanup();
  });
  function root(): string {
    const t = tempDir('tb-news-');
    dirs.push(t.cleanup);
    return t.dir;
  }
  function sampleDay(date = '2026-11-02'): NewsDay {
    return buildNewsDay({
      date,
      symbols: ['SPY', 'AAPL'],
      fetchedAt: '2026-11-04T12:00:00Z',
      records: [
        normNews(article(1, `${date}T13:00:00Z`, { headline: `Caf${ch(0xe9)} ${EM_DASH} ${GRIN}` }))!,
        normNews(article(2, `${date}T15:00:00Z`, { symbols: ['AAPL', 'MSFT'] }))!,
        normNews(article(3, `${date}T22:00:00Z`, { updated_at: '2026-11-05T10:00:00Z' }))!,
      ],
    });
  }

  it('writes a gzip file per day and reads it back unchanged', () => {
    const dir = root();
    const day = sampleDay();
    const w = writeNewsDay(dir, day);
    expect(w.path).toBe(join(dir, 'news', '2026-11-02.json.gz'));
    expect(newsPath(dir, '2026-11-02')).toBe(w.path);
    const bytes = new Uint8Array(readFileSync(w.path));
    expect(w.bytes).toBe(bytes.length);
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    expect(JSON.parse(strFromU8(gunzipSync(bytes)))).toEqual(day);
    // Nothing but the finished file: the temp file was renamed into place.
    expect(readdirSync(join(dir, 'news'))).toEqual(['2026-11-02.json.gz']);
    expect(readNewsDay(dir, '2026-11-02')).toEqual(day);
    expect(readNewsDay(dir, '2026-11-02')!.items.map((n) => n.tick)).toEqual([-1_080, 360, 5_400]);
  });

  it('encodes a day to the same bytes every time, and a rewrite replaces the file', () => {
    const dir = root();
    const day = sampleDay();
    expect(encodeNewsDay(day)).toEqual(encodeNewsDay(structuredClone(day)));
    expect(decodeNewsDay(encodeNewsDay(day))).toEqual(day);
    expect(decodeNewsDay(strToU8(JSON.stringify(day)))).toEqual(day);
    writeNewsDay(dir, day);
    const fewer: NewsDay = { ...day, items: day.items.slice(0, 1) };
    writeNewsDay(dir, fewer);
    expect(readNewsDay(dir, '2026-11-02')).toEqual(fewer);
    expect(readdirSync(join(dir, 'news'))).toEqual(['2026-11-02.json.gz']);
  });

  it('answers null for a day never fetched and lists the days it has', () => {
    const dir = root();
    expect(readNewsDay(dir, '2026-11-02')).toBeNull();
    expect(listNewsDays(dir)).toEqual([]);
    expect(existsSync(join(dir, 'news'))).toBe(false);
    writeNewsDay(dir, sampleDay('2026-11-03'));
    writeNewsDay(dir, sampleDay('2026-10-30'));
    writeFileSync(join(dir, 'news', 'notes.txt'), 'not a day');
    writeFileSync(join(dir, 'news', '2026-11-04.json.gz.tmp-1-1'), 'half a day');
    expect(listNewsDays(dir)).toEqual(['2026-10-30', '2026-11-03']);
    expect(readNewsDay(dir, '2026-11-02')).toBeNull();
    expect(readNewsDay(dir, '2026-10-30')?.date).toBe('2026-10-30');
  });

  it('refuses a damaged file, the wrong day and the wrong shape', () => {
    const dir = root();
    mkdirSync(join(dir, 'news'));
    const path = (date: string) => join(dir, 'news', `${date}.json.gz`);
    writeFileSync(path('2026-11-02'), new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3]));
    expect(() => readNewsDay(dir, '2026-11-02')).toThrow(/2026-11-02\.json\.gz/);
    writeFileSync(path('2026-11-03'), encodeNewsDay(sampleDay('2026-11-04')));
    expect(() => readNewsDay(dir, '2026-11-03')).toThrow(/holds 2026-11-04, not 2026-11-03/);
    writeFileSync(path('2026-11-05'), 'this is not json');
    expect(() => readNewsDay(dir, '2026-11-05')).toThrow(/2026-11-05\.json\.gz/);
    const day = sampleDay();
    const broken: unknown[] = [
      null,
      [],
      'day',
      { ...day, date: 'today' },
      { ...day, fetchedAt: 5 },
      { ...day, symbols: 'SPY' },
      { ...day, items: {} },
      { ...day, items: [null] },
      { ...day, items: [{ ...day.items[0], tick: 1.5 }] },
      { ...day, items: [{ ...day.items[0], tick: '3' }] },
      { ...day, items: [{ ...day.items[0], body: undefined }] },
      { ...day, items: [{ ...day.items[0], symbols: [1] }] },
    ];
    for (const b of broken) {
      expect(() => decodeNewsDay(strToU8(JSON.stringify(b)))).toThrow('not a news day');
    }
  });

  it('refuses a date that is not a date, so a path cannot leave the archive', () => {
    const dir = root();
    for (const bad of ['../x', '2026-11-2', '2026-11-02/..', '', '2026-11-02.json']) {
      expect(() => newsPath(dir, bad)).toThrow(/bad date/);
      expect(() => readNewsDay(dir, bad)).toThrow(/bad date/);
      expect(() => writeNewsDay(dir, { ...sampleDay(), date: bad })).toThrow(/bad date/);
    }
    expect(existsSync(join(dir, 'news'))).toBe(false);
  });
});
