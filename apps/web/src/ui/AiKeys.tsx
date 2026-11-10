/**
 * Options, AI keys: the companies whose language models can read news for the player's desk, whether
 * the free house key is ready for each, and the player's own key for each.
 *
 * SAFETY: a key the player pastes lives in one password field and nowhere else on this page. It is
 * read from the field when "Save key" is pressed, sent once to the game server on this machine
 * (ai/api.ts), and the field is emptied the moment that request settles, whether it worked or not.
 * It is never put in React state, the store, browser storage, a URL, a log or a message. The server
 * answers with the key's last four characters, and those are all this page ever shows.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { AiError, deleteKey, type ProviderInfo, saveKey, testModel } from '../ai/api.ts';
import { refreshProviders, useProviders } from '../ai/useProviders.ts';
import { useStore } from '../store.ts';

/** Set by `openAiKeys`: the next AI keys section to appear starts with its list showing. */
let showNext = false;

/** Open Options with the list of keys already showing, for a reader on the desk that needs a key. */
export function openAiKeys(): void {
  showNext = true;
  useStore.getState().setOptions(true);
}

type Busy = 'save' | 'remove' | 'own' | 'house';

interface Note {
  tone: 'good' | 'bad';
  text: string;
}

const WORKING: Record<Busy, string> = {
  save: 'Saving the key…',
  remove: 'Removing the key…',
  own: 'Testing your key…',
  house: 'Testing the house key…',
};

const LIST = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });
const count = (n: number): string => n.toLocaleString('en-US');

/** Scrolling glides unless the player has asked for less motion. */
function glide(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

/** The server's own sentence when it sent one, which is always safe to show. */
function said(err: unknown, fallback: string): string {
  return err instanceof AiError ? err.message : fallback;
}

function ownStatus(p: ProviderInfo): string {
  if (!p.own.set) return 'No key of yours';
  return p.own.last4 ? `Your key ends in ${p.own.last4}` : 'Your key is saved';
}

/** Where one provider's key is pasted, tested and removed. */
function KeyPanel({ id, p }: { id: string; p: ProviderInfo }) {
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const input = useId();

  const save = async () => {
    const el = field.current;
    if (!el || busy !== null) return;
    if (el.value.trim() === '') {
      setNote({ tone: 'bad', text: 'Paste a key first.' });
      el.focus();
      return;
    }
    setBusy('save');
    setNote(null);
    let saved = false;
    try {
      const last4 = await saveKey(p.id, el.value);
      saved = true;
      // A very short key has no ending the server will show.
      setNote({ tone: 'good', text: last4 ? `Key saved. It ends in ${last4}.` : 'Key saved.' });
    } catch (err) {
      setNote({ tone: 'bad', text: said(err, 'The key was not saved.') });
    } finally {
      // The field held the only copy of the key on this page. Empty it whatever happened.
      el.value = '';
    }
    if (saved) await refreshProviders();
    setBusy(null);
  };

  const remove = async () => {
    if (busy !== null) return;
    setBusy('remove');
    setNote(null);
    try {
      await deleteKey(p.id);
      setNote({ tone: 'good', text: 'Key removed.' });
      // "Remove key" is about to leave the page: keep the keyboard somewhere useful.
      field.current?.focus();
      await refreshProviders();
    } catch (err) {
      setNote({ tone: 'bad', text: said(err, 'The key was not removed.') });
    }
    setBusy(null);
  };

  const test = async (source: 'own' | 'house') => {
    if (busy !== null) return;
    setBusy(source);
    setNote(null);
    const out = await testModel(p.id, source);
    setNote(
      out.ok
        ? {
            tone: 'good',
            text: `${out.model} answered in ${count(out.ms)} ms. ${source === 'own' ? 'Your key works.' : 'The house key works.'}`,
          }
        : { tone: 'bad', text: out.error },
    );
    // A house test spends one of the day's free readings.
    if (source === 'house') await refreshProviders();
    setBusy(null);
  };

  // Not `disabled`: a button that is switched off while it has the keyboard would drop it.
  const off = busy !== null ? true : undefined;

  return (
    <section className="aik-panel" id={id} aria-label={`${p.name} keys`}>
      <div className="aik-block">
        <label className="aik-label" htmlFor={input}>
          {p.own.set ? `Replace your ${p.name} key` : `Your ${p.name} key`}
        </label>
        <div className="aik-entry">
          <input
            ref={field}
            id={input}
            className="aik-input"
            type="password"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            // Ask password managers not to offer to keep it.
            data-1p-ignore=""
            data-lpignore="true"
            data-bwignore=""
            placeholder="Paste it here"
            aria-describedby={`${input}-hint`}
            readOnly={busy === 'save'}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              void save();
            }}
          />
          <button type="button" className="btn btn-primary" aria-disabled={off} onClick={() => void save()}>
            Save key
          </button>
        </div>
        <p className="aik-hint" id={`${input}-hint`}>
          A key is the long password {p.name} gives your account so that a program can use its models. It goes
          to the game server on this machine, which locks it away. This page never shows it again.
        </p>
        {p.own.set && (
          <div className="aik-line">
            <span>{ownStatus(p)}.</span>
            <span className="aik-acts">
              <button type="button" className="btn" aria-disabled={off} onClick={() => void test('own')}>
                Test your key
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                aria-disabled={off}
                onClick={() => void remove()}
              >
                Remove key
              </button>
            </span>
          </div>
        )}
      </div>
      <div className="aik-line">
        {p.house ? (
          <>
            <span>
              House key ready.{p.houseModels.length > 0 && ` It runs ${LIST.format(p.houseModels)}.`} A test
              spends one free reading.
            </span>
            <span className="aik-acts">
              <button type="button" className="btn" aria-disabled={off} onClick={() => void test('house')}>
                Test house key
              </button>
            </span>
          </>
        ) : (
          <span>This server has no house key for {p.name}, so only a key of your own will work here.</span>
        )}
      </div>
      <p className="aik-note" role="status" data-tone={busy === null ? note?.tone : undefined}>
        {busy !== null ? WORKING[busy] : (note?.text ?? '')}
      </p>
    </section>
  );
}

function ProviderItem({ p, open, onToggle }: { p: ProviderInfo; open: boolean; onToggle(): void }) {
  const panel = useId();
  const item = useRef<HTMLLIElement>(null);
  const house = p.house ? 'House key ready' : 'No house key';
  const own = ownStatus(p);
  // A row near the bottom of the menu opens out of sight: bring all of it into view.
  useEffect(() => {
    if (open) item.current?.scrollIntoView({ block: 'nearest', behavior: glide() });
  }, [open]);
  return (
    <li className="aik-item" ref={item} data-open={open || undefined}>
      <button
        type="button"
        className="aik-row"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        aria-label={`${p.name}: ${house}, ${own}`}
        onClick={onToggle}
      >
        <span className="aik-name">{p.name}</span>
        <span className="aik-stat" data-on={p.house || undefined}>
          <i aria-hidden="true" />
          {house}
        </span>
        <span className="aik-stat own" data-on={p.own.set || undefined}>
          <i aria-hidden="true" />
          {own}
        </span>
        <svg className="aik-caret" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" />
        </svg>
      </button>
      {open && <KeyPanel id={panel} p={p} />}
    </li>
  );
}

function KeyList({ id }: { id: string }) {
  const { data, error, loading, refresh } = useProviders();
  const [picked, setPicked] = useState<string | null>(null);
  // The hook fetches the first list. One that was already here may be out of date: the allowance moves.
  const stale = useRef(data !== null && error === null);
  useEffect(() => {
    if (!stale.current) return;
    stale.current = false;
    void refreshProviders();
  }, []);

  // The list opens below the fold of the menu. Once it has something to show, bring the whole group
  // to the top so it can be read. A frame later: on arriving through `openAiKeys` the menu is not on
  // screen until its own effect has run.
  const root = useRef<HTMLDivElement>(null);
  const settled = data !== null || error !== null;
  useEffect(() => {
    if (!settled) return;
    const frame = requestAnimationFrame(() => {
      root.current?.closest('.opt-group')?.scrollIntoView({ block: 'start', behavior: glide() });
    });
    return () => cancelAnimationFrame(frame);
  }, [settled]);

  const anyHouse = data?.providers.some((p) => p.house) ?? false;

  return (
    <div className="aik" id={id} ref={root}>
      <p className="aik-about">
        Each company below runs language models. The house key is ours and free: it only runs a short list of
        cheap models, up to a daily allowance. A key of your own runs any model that company has, and the
        company bills you for it.
      </p>
      {error !== null ? (
        <div className="aik-down" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn"
            aria-disabled={loading || undefined}
            onClick={() => {
              if (!loading) void refresh();
            }}
          >
            {loading ? 'Trying…' : 'Try again'}
          </button>
        </div>
      ) : data === null ? (
        <p className="aik-wait" role="status">
          Asking the game server…
        </p>
      ) : (
        <>
          <p className="aik-allowance">
            {anyHouse && data.house.cap > 0 ? (
              <>
                Free readings today: <strong className="num">{count(data.house.used)}</strong> of{' '}
                {count(data.house.cap)} used. One reading is one news item read by a model.
              </>
            ) : (
              'This server has no free readings to give, so every model here needs a key of your own.'
            )}
          </p>
          <ul className="aik-list" aria-label="Companies that run language models">
            {data.providers.map((p) => (
              <ProviderItem
                key={p.id}
                p={p}
                open={picked === p.id}
                onToggle={() => setPicked(picked === p.id ? null : p.id)}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** The AI keys group of the options menu. Nothing is asked of the server until the list is shown. */
export function AiKeys() {
  const [open, setOpen] = useState(showNext);
  const wanted = useRef(showNext);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();

  // Arriving through `openAiKeys`: once the menu is on screen, start the keyboard at this group.
  useEffect(() => {
    showNext = false;
    if (!wanted.current) return;
    const frame = requestAnimationFrame(() => {
      wanted.current = false;
      toggle.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <section className="opt-group">
      <h3>AI keys</h3>
      <div className="opt-rows">
        <div className="opt-row">
          <span className="opt-text">
            <span className="opt-label">Language models</span>
            <span className="opt-hint">Keys for the models that can read the news for your desk.</span>
          </span>
          <span className="opt-control">
            <button
              type="button"
              className="btn"
              ref={toggle}
              aria-expanded={open}
              aria-controls={open ? id : undefined}
              onClick={() => setOpen(!open)}
            >
              {open ? 'Hide keys' : 'Show keys'}
            </button>
          </span>
        </div>
        {open && <KeyList id={id} />}
      </div>
    </section>
  );
}
