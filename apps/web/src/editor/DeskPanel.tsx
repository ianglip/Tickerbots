/**
 * The news desk: up to four readers, each a short line from a news source to a signal.
 *
 *   1 Watch   the source the reader takes its news from
 *   2 Tidy    filters that throw items away before anything is paid for
 *   3 Read    the model that turns an item into a score and a confidence
 *   4 Send    the signal the answer is written to, and how strong it must be
 *
 * Under the readers, the day's news runs through the desk as it stands, so every change shows at once
 * which items now raise a signal and which are dropped. It shows what the desk says, never which way
 * the price went: that is for the player to judge, and for the analyst to count over the hidden days.
 */
import { type LevelDef, levelDay } from '@tb/content';
import {
  type DeskRead,
  type DeskSpec,
  type LlmChoice,
  MODELS,
  type ModelId,
  type NewsItem,
  type NewsSource,
  type ReaderSpec,
  reader,
  readerCost,
  readerLatency,
  runDesk,
  SOURCES,
} from '@tb/desk';
import { UNITS_PER_DOLLAR } from '@tb/engine';
import { useEffect, useId, useMemo, useState } from 'react';
import { type TestResponse, testModel } from '../ai/api.ts';
import { providersSnapshot, useProviders } from '../ai/useProviders.ts';
import { GLOSSARY } from '../analyst/glossary.ts';
import { clock } from '../arena/panels.tsx';
import { openAiKeys } from '../ui/AiKeys.tsx';
import { dollars, plural } from '../ui/format.ts';
import { Term } from '../ui/Term.tsx';
import { InfoDot, Tip } from '../ui/Tip.tsx';
import { signalName } from './describe.ts';
import '../styles/desk.css';

const MAX_INSTRUCTIONS = 2_000;

/** Words as the player types them: separated by commas or spaces. */
function parseWords(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[\s,;]+/)
        .filter(Boolean),
    ),
  ];
}

function WordsField(props: {
  label: string;
  value: readonly string[];
  placeholder: string;
  onChange: (words: string[]) => void;
}) {
  const id = useId();
  const [text, setText] = useState(props.value.join(', '));
  const key = props.value.join(',');
  // Follow a change made elsewhere (a reset, an undo), but never rewrite what is being typed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the words, not by the array
  useEffect(() => {
    setText((was) => (parseWords(was).join(',') === key ? was : props.value.join(', ')));
  }, [key]);
  return (
    <div className="field desk-wide">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        value={text}
        placeholder={props.placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          props.onChange(parseWords(e.target.value));
        }}
      />
    </div>
  );
}

function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <div className="row">
        <input
          id={id}
          type="number"
          min={props.min}
          max={props.max}
          value={props.value}
          onChange={(e) => {
            const v = Math.round(Number(e.target.value) || 0);
            props.onChange(Math.max(props.min, Math.min(props.max, v)));
          }}
        />
        {props.unit && <span className="unit">{props.unit}</span>}
      </div>
    </div>
  );
}

function Pick<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Text that is only handed on when the player leaves the field. Every change to a language-model
 * reader is re-measured by having the model read twenty days of news again, so a half-typed
 * instruction must not count as a change.
 */
function LateText(props: {
  label: string;
  value: string;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  /** Suggestions to pick from, for a one-line field. */
  options?: readonly string[];
  onCommit: (v: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  const commit = () => {
    if (text.trim() !== props.value) props.onCommit(text.trim());
  };
  return (
    <div className="field desk-wide">
      <label htmlFor={id}>{props.label}</label>
      {props.rows ? (
        <textarea
          id={id}
          rows={props.rows}
          maxLength={props.maxLength}
          value={text}
          placeholder={props.placeholder}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
        />
      ) : (
        <>
          <input
            id={id}
            value={text}
            list={`${id}-list`}
            maxLength={props.maxLength}
            placeholder={props.placeholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <datalist id={`${id}-list`}>
            {(props.options ?? []).map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </>
      )}
    </div>
  );
}

/** Two or three choices side by side, one of them pressed. */
function Choice<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="field desk-choice">
      <legend className="label">{props.label}</legend>
      <div className="pick-seg">
        {props.options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === props.value}
            disabled={o.disabled}
            title={o.title}
            onClick={() => props.onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * A first choice for a new language-model reader: a provider with a free house key, if there is one.
 * Anthropic's house model goes first: in the lab (`npm run lab -- news`) it called far more true stories
 * than the others at the same price, and answered sooner.
 */
function defaultLlm(): LlmChoice {
  const list = providersSnapshot().data?.providers ?? [];
  const p =
    list.find((x) => x.house && x.id === 'anthropic') ??
    list.find((x) => x.house) ??
    list.find((x) => x.own.set);
  return p ? { provider: p.id, key: p.house ? 'house' : 'own' } : { provider: 'openai', key: 'house' };
}

/** Asks the server for its providers as soon as a desk that may use them opens. */
function ProvidersWarmup() {
  useProviders();
  return null;
}

/** The language model behind a reader: whose it is, which one, and what else it is told. */
function LlmFields({ llm, onChange }: { llm: LlmChoice; onChange: (llm: LlmChoice) => void }) {
  const { data, error, loading, refresh } = useProviders();
  const [test, setTest] = useState<{ busy: boolean; result: TestResponse | null }>({
    busy: false,
    result: null,
  });
  if (!data) {
    return (
      <div className="desk-llm">
        <p className="desk-note" role="status">
          {loading || !error ? 'Looking for language models…' : error}
        </p>
        {error && !loading && (
          <button type="button" className="btn" onClick={() => void refresh()}>
            Try again
          </button>
        )}
      </div>
    );
  }
  const provider = data.providers.find((p) => p.id === llm.provider) ?? data.providers[0];
  if (!provider) return <p className="desk-note">The server offers no language models.</p>;
  const models = llm.key === 'house' ? provider.houseModels : provider.models;
  const model =
    llm.model && (llm.key === 'own' || models.includes(llm.model)) ? llm.model : provider.defaultModel;
  const listed = models.includes(model) ? models : [model, ...models];
  const ready = llm.key === 'house' ? provider.house : provider.own.set;
  const pick = (next: Partial<LlmChoice>) => {
    setTest({ busy: false, result: null });
    onChange({ ...llm, provider: provider.id, ...next });
  };
  return (
    <div className="desk-llm">
      <Pick
        label="Provider"
        value={provider.id}
        options={data.providers.map((p) => ({ value: p.id, label: p.name }))}
        onChange={(id) => {
          const p = data.providers.find((x) => x.id === id)!;
          // Keep the kind of key if the new provider has one; a model belongs to its provider.
          const key =
            llm.key === 'own' && p.own.set ? 'own' : p.house ? 'house' : p.own.set ? 'own' : llm.key;
          pick({ provider: id, key, model: undefined });
        }}
      />
      <Choice
        label="Key"
        value={llm.key}
        options={[
          {
            value: 'house',
            label: 'House key',
            disabled: !provider.house,
            title: provider.house
              ? 'Free, with a daily allowance and a short list of models'
              : `This server has no house key for ${provider.name}`,
          },
          {
            value: 'own',
            label: provider.own.set ? `My key …${provider.own.last4 ?? ''}` : 'My key',
            disabled: !provider.own.set,
            title: provider.own.set ? 'Billed to you by the provider' : 'Add your key in Options first',
          },
        ]}
        onChange={(key) => pick({ key, model: undefined })}
      />
      {llm.key === 'own' ? (
        // The player's own key may run any model the provider has: pick one, or type its id.
        <LateText
          label="Model"
          value={model}
          options={provider.models}
          maxLength={100}
          onCommit={(m) => pick({ model: m || undefined })}
        />
      ) : (
        <Pick
          label="Model"
          value={model}
          options={listed.map((m) => ({ value: m, label: m }))}
          onChange={(m) => pick({ model: m })}
        />
      )}
      <LateText
        label="Extra instructions (optional)"
        rows={2}
        maxLength={MAX_INSTRUCTIONS}
        value={llm.instructions ?? ''}
        placeholder="For example: treat a guidance cut as worse than a missed quarter."
        onCommit={(text) => pick({ instructions: text || undefined })}
      />
      <div className="desk-test">
        <button
          type="button"
          className="btn"
          disabled={!ready || test.busy}
          onClick={async () => {
            setTest({ busy: true, result: null });
            const result = await testModel(provider.id, llm.key, model);
            setTest({ busy: false, result });
            // A house test spends one of the day's free readings.
            if (llm.key === 'house') void refresh();
          }}
        >
          {test.busy ? 'Testing…' : 'Test'}
        </button>
        {!provider.own.set && (
          <button type="button" className="btn btn-quiet" onClick={openAiKeys}>
            Add my key in Options
          </button>
        )}
        <p className="desk-note" role="status">
          {test.result
            ? test.result.ok
              ? `${test.result.model} answered in ${test.result.ms} ms.`
              : test.result.error
            : ready
              ? `Each item this reader is shown is sent to ${provider.name} to be read. Prices never leave this computer. A language model scores most news near zero, so keep the minimum score low.${
                  llm.key === 'house'
                    ? ` Free readings today: ${data.house.used.toLocaleString('en-US')} of ${data.house.cap.toLocaleString('en-US')} used. Measuring a change reads about 30 days of news.`
                    : ''
                }`
              : llm.key === 'house'
                ? `This server has no house key for ${provider.name}. Pick another provider, or add your own key.`
                : `Add your ${provider.name} key in Options to use it here.`}
        </p>
      </div>
    </div>
  );
}

function ReaderCard({
  r,
  n,
  lv,
  onChange,
  onRemove,
}: {
  r: ReaderSpec;
  n: number;
  lv: LevelDef;
  onChange: (r: ReaderSpec) => void;
  onRemove: (() => void) | null;
}) {
  const rules = lv.desk!;
  const nameId = useId();
  const set = (patch: Partial<ReaderSpec>) => onChange({ ...r, ...patch });
  const model = MODELS[r.model];
  const latency = readerLatency(r);
  const cost = readerCost(r) / UNITS_PER_DOLLAR;
  // Sources and models this level does not offer stay listed if a saved desk still names them.
  const sources = rules.sources.includes(r.source) ? rules.sources : [r.source, ...rules.sources];
  const models = rules.models.includes(r.model) ? rules.models : [r.model, ...rules.models];
  return (
    <article className="reader" aria-label={`Reader ${n}: ${r.name}`}>
      <header className="reader-head">
        <span className="reader-num num" aria-hidden="true">
          {n}
        </span>
        <label className="sr-only" htmlFor={nameId}>
          Reader name
        </label>
        <input
          id={nameId}
          className="reader-name"
          value={r.name}
          maxLength={24}
          onChange={(e) => set({ name: e.target.value })}
        />
        {onRemove && (
          <button type="button" className="btn btn-quiet danger" onClick={onRemove}>
            Remove
          </button>
        )}
      </header>

      <section className="reader-step" aria-label="Watch">
        <h5>
          <span className="step-n num">1</span> Watch
        </h5>
        <div className="reader-fields">
          <Pick
            label="Source"
            value={r.source}
            options={sources.map((id: NewsSource) => ({ value: id, label: SOURCES[id].name }))}
            onChange={(source) => set({ source })}
          />
          <InfoDot info={{ title: SOURCES[r.source].name, what: SOURCES[r.source].blurb }} />
        </div>
      </section>

      <section className="reader-step" aria-label="Tidy">
        <h5>
          <span className="step-n num">2</span> Tidy
          <InfoDot info={GLOSSARY.wordFilter} label="About filters" />
        </h5>
        <div className="reader-fields">
          <label className="desk-check">
            <input
              type="checkbox"
              checked={r.symbolOnly}
              onChange={(e) => set({ symbolOnly: e.target.checked })}
            />
            Only news about {lv.scenario.synth.symbol}
          </label>
          <WordsField
            label="Keep only items with any of these words"
            value={r.include}
            placeholder="every item"
            onChange={(include) => set({ include })}
          />
          <WordsField
            label="Drop items with any of these words"
            value={r.exclude}
            placeholder="none"
            onChange={(exclude) => set({ exclude })}
          />
          <NumberField
            label="Drop repeats within"
            value={r.dedupe}
            min={0}
            max={720}
            unit="ticks (0 keeps them)"
            onChange={(dedupe) => set({ dedupe })}
          />
        </div>
      </section>

      <section className="reader-step" aria-label="Read">
        <h5>
          <span className="step-n num">3</span> Read
        </h5>
        <div className="reader-fields">
          <Pick
            label="Model"
            value={r.model}
            options={models.map((id: ModelId) => ({ value: id, label: MODELS[id].name }))}
            onChange={(next) =>
              set({
                model: next,
                // A reader still called after its model follows the model.
                name: r.name === model.name ? MODELS[next].name : r.name,
                // The "any news" model never takes a side, so a score filter would silence it. A
                // language model scores ordinary news low (the lab: under 20 for most true stories).
                minScore: next === 'alert' ? 0 : next === 'llm' ? Math.min(r.minScore, 5) : r.minScore,
                llm: next === 'llm' ? (r.llm ?? defaultLlm()) : r.llm,
              })
            }
          />
          <InfoDot info={{ title: model.name, what: model.blurb }} />
          <Choice
            label="Reads"
            value={r.model === 'numbers' ? 'full' : r.part}
            options={[
              { value: 'headline', label: 'Headline', disabled: r.model === 'numbers' },
              {
                value: 'full',
                label: 'Full text',
                disabled: r.model === 'alert',
                title: 'One tick slower and twice the price',
              },
            ]}
            onChange={(part) => set({ part })}
          />
          <p className="desk-note desk-wide">
            {r.model === 'alert'
              ? 'Arrives the same tick, free. It only says that something was published.'
              : `Arrives ${plural(latency, 'tick')} after the item, for ${dollars(cost)} an item.`}
          </p>
          {r.model === 'lexicon' && (
            <>
              <WordsField
                label="Also count as good words"
                value={r.words?.up ?? []}
                placeholder="none"
                onChange={(up) => set({ words: { up, down: r.words?.down ?? [] } })}
              />
              <WordsField
                label="Also count as bad words"
                value={r.words?.down ?? []}
                placeholder="none"
                onChange={(down) => set({ words: { up: r.words?.up ?? [], down } })}
              />
            </>
          )}
          {r.model === 'llm' && <LlmFields llm={r.llm ?? defaultLlm()} onChange={(llm) => set({ llm })} />}
        </div>
      </section>

      <section className="reader-step" aria-label="Send">
        <h5>
          <span className="step-n num">4</span> Send
        </h5>
        <div className="reader-fields">
          <Pick
            label="Signal"
            value={String(r.channel)}
            options={[0, 1, 2, 3].map((ch) => ({ value: String(ch), label: signalName(ch) }))}
            onChange={(ch) => set({ channel: Number(ch) })}
          />
          <NumberField
            label="Only if the score is at least"
            value={r.minScore}
            min={0}
            max={100}
            onChange={(minScore) => set({ minScore })}
          />
          <NumberField
            label="and confidence at least"
            value={r.minConf}
            min={0}
            max={100}
            onChange={(minConf) => set({ minConf })}
          />
        </div>
      </section>
    </article>
  );
}

const VERDICT: Record<DeskRead['status'], { text: string; tip: string }> = {
  signal: { text: '', tip: 'Sent to the bots.' },
  weak: {
    text: 'too weak',
    tip: 'Read and paid for, then thrown away: under the minimum score or confidence.',
  },
  other: { text: 'other company', tip: 'About another company, so this reader skipped it.' },
  filtered: {
    text: 'filtered out',
    tip: 'A word filter threw it away before the model saw it. Nothing was paid.',
  },
  repeat: { text: 'repeat', tip: 'It says what an earlier item said, so it was dropped. Nothing was paid.' },
  unread: { text: 'read when you run', tip: 'A language model reads this when the session runs.' },
  late: { text: 'too late', tip: 'The reading would have arrived after the closing bell.' },
};

/** What one reader made of one item, as a chip: the signal and its score, or why there was none. */
export function Verdict({ rd }: { rd: DeskRead }) {
  if (rd.status !== 'signal') {
    const v = VERDICT[rd.status];
    return (
      <Tip info={{ title: v.text, what: v.tip }}>
        <button type="button" className={`tip-btn verdict verdict-${rd.status}`}>
          {v.text}
        </button>
      </Tip>
    );
  }
  const tone = rd.score > 0 ? 'up' : rd.score < 0 ? 'down' : 'flat';
  return (
    <Tip
      info={{
        title: `Signal ${signalName(rd.channel)}`,
        what: `Score ${rd.score > 0 ? '+' : ''}${rd.score}, confidence ${rd.conf}. It reaches the bots at ${clock(rd.at)}, ${plural(rd.at - rd.tick, 'tick')} after the item.`,
      }}
    >
      <button type="button" className={`tip-btn verdict verdict-signal ${tone}`}>
        <span className="verdict-ch">{signalName(rd.channel)}</span>
        <span className="num">
          {rd.score > 0 ? '+' : rd.score < 0 ? '−' : ''}
          {Math.abs(rd.score)}
        </span>
      </button>
    </Tip>
  );
}

/** The day's news with what each reader made of every item. */
export function DeskFeed({
  news,
  desk,
  reads,
  upTo,
}: {
  news: readonly NewsItem[];
  desk: DeskSpec;
  reads: readonly DeskRead[];
  /** Show only items published by this tick (the arena's clock); everything when left out. */
  upTo?: number;
}) {
  const byItem = useMemo(() => {
    const m = new Map<string, Map<string, DeskRead>>();
    for (const rd of reads) {
      let row = m.get(rd.item);
      if (!row) {
        row = new Map();
        m.set(rd.item, row);
      }
      row.set(rd.reader, rd);
    }
    return m;
  }, [reads]);
  const items = upTo === undefined ? news : news.filter((n) => n.tick <= upTo);
  if (items.length === 0) return <p className="desk-note">No news yet.</p>;
  return (
    <table className="desk-feed">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Source</th>
          <th scope="col">Item</th>
          {desk.readers.map((r) => (
            <th scope="col" key={r.id} className="feed-reader">
              {r.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <td className="num feed-time">{clock(item.tick)}</td>
            <td className="feed-source">{SOURCES[item.source].name}</td>
            <td className="feed-item">
              <span className="feed-headline">{item.headline}</span>
              {item.body && <span className="feed-body">{item.body}</span>}
            </td>
            {desk.readers.map((r) => {
              const rd = byItem.get(item.id)?.get(r.id);
              return (
                <td key={r.id} className="feed-verdict">
                  {rd ? <Verdict rd={rd} /> : <span className="verdict-none">not watching</span>}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DeskPanel({
  lv,
  desk,
  problems,
  onChange,
}: {
  lv: LevelDef;
  desk: DeskSpec;
  /** What stops this desk from running, in sentences. */
  problems: readonly string[];
  /** Replace the desk; null puts the level's starter desk back. */
  onChange: (desk: DeskSpec | null) => void;
}) {
  const rules = lv.desk!;
  const symbol = lv.scenario.synth.symbol;
  const news = useMemo(() => levelDay(lv, 0).news, [lv]);
  const run = useMemo(
    () => runDesk(desk, news, { symbol, ticks: lv.scenario.ticks }),
    [desk, news, symbol, lv.scenario.ticks],
  );
  const signals = run.reads.filter((x) => x.status === 'signal').length;
  const full = desk.readers.length >= rules.maxReaders;
  const add = () => {
    const ids = new Set(desk.readers.map((r) => r.id));
    let k = 1;
    while (ids.has(`r${k}`)) k += 1;
    const taken = new Set(desk.readers.map((r) => r.channel));
    const channel = [0, 1, 2, 3].find((ch) => !taken.has(ch)) ?? 0;
    const model = rules.models.includes('lexicon') ? 'lexicon' : rules.models[0]!;
    onChange({
      readers: [
        ...desk.readers,
        reader({
          id: `r${k}`,
          model,
          source: rules.sources[0]!,
          channel,
          name: `Reader ${desk.readers.length + 1}`,
        }),
      ],
    });
  };
  return (
    <section className="desk" aria-label="Your news desk">
      {rules.models.includes('llm') && <ProvidersWarmup />}
      <div className="desk-head">
        <h3>News desk</h3>
        <p className="hint">
          Each <Term k="reader">reader</Term> watches a source, tidies it, reads every item with a model and
          writes a number to a <Term k="signal">signal</Term> your bots can check.
        </p>
        <div className="desk-tools">
          <span className="desk-count">
            {desk.readers.length} of {rules.maxReaders} {rules.maxReaders === 1 ? 'reader' : 'readers'}
          </span>
          <button type="button" className="btn" onClick={add} disabled={full}>
            Add a reader
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => onChange(null)}>
            Starter desk
          </button>
        </div>
      </div>
      <div className="desk-scroll">
        {problems.length > 0 && (
          <p className="desk-problem" role="status">
            {problems[0]}
            {problems.length > 1 ? ` (+${problems.length - 1} more)` : ''}
          </p>
        )}
        {desk.readers.length === 0 ? (
          <p className="desk-empty">
            The desk is empty, so no news reaches your bots. Add a reader to give them a signal.
          </p>
        ) : (
          <div className="readers">
            {desk.readers.map((r, k) => (
              <ReaderCard
                key={r.id}
                r={r}
                n={k + 1}
                lv={lv}
                onChange={(next) =>
                  onChange({ readers: desk.readers.map((x) => (x.id === r.id ? next : x)) })
                }
                onRemove={() => onChange({ readers: desk.readers.filter((x) => x.id !== r.id) })}
              />
            ))}
          </div>
        )}
        <div className="desk-preview">
          <div className="desk-preview-head">
            <h4>Today’s news, through this desk</h4>
            <p className="desk-note" role="status">
              {plural(signals, 'signal')} sent, {dollars(run.bill / UNITS_PER_DOLLAR)} to read them.
              {run.unread > 0 ? ` ${plural(run.unread, 'item')} wait for a language model.` : ''}
            </p>
          </div>
          <DeskFeed news={news} desk={desk} reads={run.reads} />
        </div>
      </div>
    </section>
  );
}
