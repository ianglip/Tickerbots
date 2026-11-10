/**
 * Language-model readings for a level's news, gathered before a run.
 *
 * The engine never waits on a model: a desk's readings are data handed to the run. So when a fund's
 * desk has a language-model reader, the worker first asks the game's server (ai/api.ts) to read what
 * that reader would be shown on each day about to be played, and only then runs the days. The server
 * holds the keys, calls the provider and keeps every answer on disk, so the same headline is paid for
 * once. Whatever could not be read is left out, and the run counts it as unread.
 */
import { asLoadout, levelDay } from '@tb/content';
import { type LlmChoice, llmRequests, type Reading } from '@tb/desk';
import { AiError, MAX_ITEMS, readItems } from '../ai/api.ts';
import { type Entry, level, type Readings } from './compute.ts';

export interface Gathered {
  /** The readings for one window variant; undefined when the desk asks no language model. */
  at: Readings;
  /** Why some items went unread, in the server's words; null when all were read. */
  error: string | null;
}

const NONE: Gathered = { at: () => undefined, error: null };

/** Answers already fetched by this worker, by exactly what was asked. */
const known = new Map<string, Reading>();

function choiceKey(llm: LlmChoice): string {
  return JSON.stringify([llm.provider, llm.key, llm.model ?? '', llm.instructions ?? '']);
}

/** Readings for every language-model reader of `entry`'s desk, on each of the level's `variants`. */
export async function gather(levelId: string, entry: Entry, variants: readonly number[]): Promise<Gathered> {
  const lv = level(levelId);
  const desk = asLoadout(lv, entry).desk;
  if (!lv.news || !desk.readers.some((r) => r.model === 'llm' && r.llm)) return NONE;
  const ctx = { symbol: lv.scenario.synth.symbol, ticks: lv.scenario.ticks };
  const days = variants.map((v) => ({ v, requests: llmRequests(desk, levelDay(lv, v).news, ctx) }));

  // What still has to be asked, per model choice, each distinct text once.
  const todo = new Map<string, { llm: LlmChoice; texts: Set<string> }>();
  for (const day of days) {
    for (const rq of day.requests) {
      const ck = choiceKey(rq.llm);
      for (const item of rq.items) {
        if (known.has(`${ck}|${item.text}`)) continue;
        let group = todo.get(ck);
        if (!group) {
          group = { llm: rq.llm, texts: new Set() };
          todo.set(ck, group);
        }
        group.texts.add(item.text);
      }
    }
  }

  let error: string | null = null;
  for (const [ck, group] of todo) {
    const texts = [...group.texts];
    for (let from = 0; from < texts.length; from += MAX_ITEMS) {
      const batch = texts.slice(from, from + MAX_ITEMS);
      try {
        const res = await readItems(
          group.llm,
          batch.map((text, k) => ({ id: String(k), text })),
        );
        for (const r of res.results) {
          const text = batch[Number(r.id)];
          if (text !== undefined) known.set(`${ck}|${text}`, { score: r.score, conf: r.conf });
        }
        error ??= res.errors[0]?.error ?? null;
      } catch (err) {
        error ??= err instanceof AiError ? err.message : 'The language model could not be reached.';
        // The server is down or refused the request as a whole: asking again will not help.
        break;
      }
    }
  }

  const byVariant = new Map<number, Record<string, Record<string, Reading>>>();
  for (const day of days) {
    const out: Record<string, Record<string, Reading>> = {};
    for (const rq of day.requests) {
      const ck = choiceKey(rq.llm);
      const mine: Record<string, Reading> = {};
      for (const item of rq.items) {
        const hit = known.get(`${ck}|${item.text}`);
        if (hit) mine[item.id] = hit;
      }
      out[rq.reader] = mine;
    }
    byVariant.set(day.v, out);
  }
  return { at: (v) => byVariant.get(v), error };
}
