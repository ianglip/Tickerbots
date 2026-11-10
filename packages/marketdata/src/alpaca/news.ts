/**
 * News articles: GET /v1beta1/news on the market-data host, the one path the
 * allowlist admits outside /v2/stocks/. Read-only, like everything else here.
 *
 * The endpoint filters `start`/`end` (both inclusive) and sorts on an article's
 * *updated* time, not the time it was first published: an article edited three
 * days later is found only by a window that holds the edit, and it comes back
 * with the edited text. `fetchNews` returns the articles ordered by the time
 * they were first published and keeps both times, so a caller can leave out the
 * ones that were rewritten after the fact. `fetchNewsDays` reads whole trading
 * days and places every article on that day's ticks.
 */
import { buildNewsDay, type NewsDay, type NewsRecord, newsWindow } from '../news.ts';
import { isoMs, type SessionInfo } from '../session.ts';
import { assertSymbol } from './api.ts';
import { type AlpacaHttp, type Priority, paginate } from './http.ts';

export const NEWS_PATH = '/v1beta1/news';
/** The endpoint's largest page. */
export const NEWS_PAGE_MAX = 50;
/** `NewsRecord.body` is cut to this many characters. */
export const NEWS_BODY_MAX = 2_000;
/** How long past a day's window its articles are still asked for, so one edited later is found. */
export const NEWS_EDIT_SLACK_MS = 7 * 86_400_000;
/** Trading days read in one sweep (a sweep's articles are held in memory). */
export const NEWS_SWEEP_DAYS = 20;

/** One article as the endpoint sends it. Nothing is taken for granted: every field may be missing. */
export interface RawNews {
  id?: number | string | null;
  headline?: string | null;
  author?: string | null;
  /** RFC 3339: first published. */
  created_at?: string | null;
  /** RFC 3339: last edited; the time `start`, `end` and `sort` work on. */
  updated_at?: string | null;
  summary?: string | null;
  /** HTML; empty unless the request asked for it with include_content=true. */
  content?: string | null;
  url?: string | null;
  images?: unknown;
  symbols?: string[] | null;
  source?: string | null;
}

export interface NewsResponse {
  news?: RawNews[] | null;
  next_page_token?: string | null;
}

export interface NewsQuery {
  /** Articles tagged with any of these symbols; an empty list means every symbol. */
  symbols: readonly string[];
  /** RFC 3339, inclusive, compared with the article's updated time. */
  start: string;
  /** RFC 3339, inclusive, compared with the article's updated time. */
  end: string;
  /** Ask for the article text as well as the headline and summary (default true). */
  includeContent?: boolean;
  /** Page size, 1 to 50 (default 50). Every page is fetched whatever its size. */
  limit?: number;
  signal?: AbortSignal;
}

function pageSize(limit: number | undefined): number {
  if (limit === undefined) return NEWS_PAGE_MAX;
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`bad news page size: ${limit}`);
  return Math.min(limit, NEWS_PAGE_MAX);
}

/** One page of articles, oldest update first. */
export async function fetchNewsPage(
  http: AlpacaHttp,
  q: NewsQuery & { token?: string | null; priority?: Priority },
): Promise<{ items: RawNews[]; next: string | null }> {
  const res = await http.data<NewsResponse | null>(
    NEWS_PATH,
    {
      symbols: q.symbols.map(assertSymbol).join(','),
      start: q.start,
      end: q.end,
      limit: pageSize(q.limit),
      sort: 'asc',
      include_content: q.includeContent ?? true,
      page_token: q.token ?? undefined,
    },
    { priority: q.priority ?? 'backfill', ...(q.signal ? { signal: q.signal } : {}) },
  );
  return { items: Array.isArray(res?.news) ? res.news : [], next: res?.next_page_token || null };
}

/**
 * Every article tagged with one of `q.symbols` and updated within [start, end],
 * normalised, one record per article, ordered by the time it was first published.
 */
export async function fetchNews(
  http: AlpacaHttp,
  q: NewsQuery,
  priority: Priority = 'backfill',
): Promise<NewsRecord[]> {
  const byId = new Map<string, NewsRecord>();
  for await (const page of paginate((token) => fetchNewsPage(http, { ...q, token, priority }))) {
    for (const raw of page.items) {
      const rec = normNews(raw);
      // Pages run in order of update, so a second copy of an article is the newer one.
      if (rec) byId.set(rec.id, rec);
    }
  }
  return [...byId.values()].sort(compareNews);
}

/** Order by first publication, then by id (shorter ids first, so numeric ids sort as numbers). */
export function compareNews(a: NewsRecord, b: NewsRecord): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.id.length !== b.id.length) return a.id.length - b.id.length;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface NewsDaysQuery {
  /** The trading days to fill, in any order. */
  sessions: readonly SessionInfo[];
  /** The sessions around them: a day runs from the close before it to the open after it. */
  calendar: readonly SessionInfo[];
  symbols: readonly string[];
  /** Epoch ms. Nothing later is asked for, and a day whose window has not begun is left out. */
  nowMs: number;
  includeContent?: boolean;
  signal?: AbortSignal;
}

export interface FetchedNewsDay {
  session: SessionInfo;
  day: NewsDay;
  /** False while the day's window is still open: fetch it again once the next session has opened. */
  complete: boolean;
}

/**
 * The news of whole trading days, oldest day first, every article placed on its
 * day's ticks. Days whose windows touch are read in one sweep. Because the
 * endpoint finds an article by its last edit, a sweep reads on for
 * NEWS_EDIT_SLACK_MS past its last day and keeps what was first published
 * inside each day's window; an article edited later than that is missed.
 */
export async function* fetchNewsDays(
  http: AlpacaHttp,
  q: NewsDaysQuery,
  priority: Priority = 'backfill',
): AsyncGenerator<FetchedNewsDay> {
  const calendar = [...q.calendar].sort((a, b) => a.openMs - b.openMs);
  const days = [...new Map(q.sessions.map((s) => [s.date, s])).values()]
    .sort((a, b) => a.openMs - b.openMs)
    .map((session) => {
      const prev = calendar.findLast((s) => s.closeMs <= session.openMs) ?? null;
      const next = calendar.find((s) => s.openMs >= session.closeMs) ?? null;
      return { session, ...newsWindow(session, prev, next) };
    })
    .filter((d) => d.startMs <= q.nowMs);
  for (let i = 0; i < days.length; ) {
    let j = i + 1;
    while (j < days.length && j - i < NEWS_SWEEP_DAYS && days[j]!.startMs <= days[j - 1]!.endMs) j++;
    const run = days.slice(i, j);
    i = j;
    const records = await fetchNews(
      http,
      {
        symbols: q.symbols,
        start: isoMs(run[0]!.startMs),
        end: isoMs(Math.min(q.nowMs, run.at(-1)!.endMs + NEWS_EDIT_SLACK_MS)),
        includeContent: q.includeContent,
        signal: q.signal,
      },
      priority,
    );
    for (const d of run) {
      yield {
        session: d.session,
        day: buildNewsDay({
          date: d.session.date,
          symbols: q.symbols,
          records,
          fetchedAt: q.nowMs,
          startMs: d.startMs,
          endMs: d.endMs,
        }),
        complete: d.endMs <= q.nowMs,
      };
    }
  }
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function timeMs(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}

/** Only web links survive: anything else (javascript:, data:, a bare path) becomes ''. */
function webUrl(v: unknown): string {
  const s = text(v).trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    return new URL(s).href;
  } catch {
    return '';
  }
}

/**
 * The record we keep for an article, or null when it carries no usable time
 * (it could not be placed on a tick). Missing fields become '' or [].
 */
export function normNews(raw: RawNews | null | undefined): NewsRecord | null {
  if (raw === null || typeof raw !== 'object') return null;
  const updated = timeMs(raw.updated_at);
  const created = timeMs(raw.created_at) ?? updated;
  if (created === null) return null;
  const at = isoMs(created);
  const headline = plainText(text(raw.headline)).replace(/\n/g, ' ');
  const url = webUrl(raw.url);
  const symbols = Array.isArray(raw.symbols)
    ? raw.symbols
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : [];
  return {
    id: text(raw.id).trim() || url || `${at} ${headline}`.trim(),
    at,
    updatedAt: isoMs(updated ?? created),
    symbols: [...new Set(symbols)],
    headline,
    summary: plainText(text(raw.summary)),
    body: plainText(text(raw.content), NEWS_BODY_MAX),
    source: text(raw.source).trim(),
    url,
  };
}

/** Elements whose content is not text for a reader. */
const SKIPPED = new Set(['script', 'style', 'noscript', 'iframe', 'svg', 'head', 'template', 'title']);
/** Elements that start a new line. */
const BLOCKS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'br',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tr',
  'ul',
]);
const CELLS = new Set(['td', 'th']);

/** Named entities seen in article text; any other name is left as it was written. */
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['ensp', ' '],
  ['emsp', ' '],
  ['thinsp', ' '],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['sbquo', '\u201a'],
  ['ldquo', '\u201c'],
  ['rdquo', '\u201d'],
  ['bdquo', '\u201e'],
  ['hellip', '\u2026'],
  ['bull', '\u2022'],
  ['middot', '\u00b7'],
  ['prime', '\u2032'],
  ['trade', '\u2122'],
  ['reg', '\u00ae'],
  ['copy', '\u00a9'],
  ['sect', '\u00a7'],
  ['para', '\u00b6'],
  ['deg', '\u00b0'],
  ['plusmn', '\u00b1'],
  ['times', '\u00d7'],
  ['divide', '\u00f7'],
  ['minus', '\u2212'],
  ['frac12', '\u00bd'],
  ['frac14', '\u00bc'],
  ['frac34', '\u00be'],
  ['cent', '\u00a2'],
  ['pound', '\u00a3'],
  ['euro', '\u20ac'],
  ['yen', '\u00a5'],
  ['laquo', '\u00ab'],
  ['raquo', '\u00bb'],
  ['larr', '\u2190'],
  ['rarr', '\u2192'],
  ['uarr', '\u2191'],
  ['darr', '\u2193'],
]);

const ENTITY = /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});/g;

function decodeEntity(whole: string, name: string): string {
  if (name[0] !== '#') return ENTITIES.get(name) ?? whole;
  const hex = name[1] === 'x' || name[1] === 'X';
  const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
  if (!Number.isInteger(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
  // Control characters have no place in running text.
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return ' ';
  return String.fromCodePoint(code);
}

const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?:[\s/][^<>]*)?>/y;
/** Zero-width and bidirectional marks: invisible, and they split words for a model. */
const INVISIBLE = /\u200b|\u200c|\u200d|\u200e|\u200f|\u2060|\ufeff|\u00ad/g;

/**
 * HTML to plain text: tags, comments, scripts and styles go, entities are decoded
 * once, block elements end the line and white space is collapsed. A lone `<`
 * (as in "up <1%") stays. With `max`, longer text is cut and ends in an ellipsis,
 * so the result never has more than `max` characters. Runs in linear time.
 */
export function plainText(html: string, max = Number.POSITIVE_INFINITY): string {
  // Enough raw text to fill `max` characters after the white space is collapsed.
  const enough = max * 8 + 4_096;
  let out = '';
  let i = 0;
  while (i < html.length && out.length < enough) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    TAG.lastIndex = lt;
    const m = TAG.exec(html);
    if (!m) {
      out += '<';
      i = lt + 1;
      continue;
    }
    i = TAG.lastIndex;
    const name = m[2]!.toLowerCase();
    if (SKIPPED.has(name)) {
      if (m[1] === '/' || m[0].endsWith('/>')) continue;
      const close = new RegExp(`</${name}\\s*>`, 'gi');
      close.lastIndex = i;
      if (!close.exec(html)) break;
      i = close.lastIndex;
    } else if (BLOCKS.has(name)) out += '\n';
    else if (CELLS.has(name)) out += ' ';
  }
  const lines = out
    .replace(ENTITY, decodeEntity)
    .replace(INVISIBLE, '')
    .split(/[\n\r\u2028\u2029]/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return clip(lines.join('\n'), max);
}

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max < 1) return '';
  let end = max - 1;
  // Do not cut a surrogate pair in half.
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${s.slice(0, end).trimEnd()}\u2026`;
}
