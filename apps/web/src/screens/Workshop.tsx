/**
 * The workshop: build the bot, see what every change does.
 *
 *   mission bar   level, market, rivals, the three stars (forecast live), slots, Run
 *   parts         every sensor and action as a tile; locked ones show where they unlock
 *   playbook      the ticket tree, each ticket with a meter of how often it fires
 *   editor        the selected ticket as a sentence you edit in place
 *   analyst       plain-English tools that re-measure the draft on 20 hidden days per edit
 */
import { LEVEL_BY_ID, type LevelDef, RIVAL_BY_ID } from '@tb/content';
import { type Node, nodeCount, type Playbook, validate } from '@tb/playbook';
import { type KeyboardEvent, useEffect, useMemo, useState } from 'react';
import { ToolStack } from '../analyst/Cards.tsx';
import { forecastStar, type Measured, runTools, type Status, type ToolId } from '../analyst/tools.ts';
import { Inspector } from '../editor/Inspector.tsx';
import { addNode, moveNode, removeNode, updateNode } from '../editor/ops.ts';
import { Palette } from '../editor/Palette.tsx';
import { Scouting } from '../editor/Scouting.tsx';
import { fromShareCode, toShareCode } from '../editor/share.ts';
import { TreeView } from '../editor/TreeView.tsx';
import { labWorker, simWorker } from '../sim/client.ts';
import type { Profile } from '../sim/types.ts';
import { useDraft, useStore } from '../store.ts';
import { Slots } from '../ui/charts.tsx';
import { shortDate } from '../ui/format.ts';
import { Term } from '../ui/Term.tsx';
import { InfoDot, Tip } from '../ui/Tip.tsx';

const ANALYST: ToolId[] = [
  'impact',
  'outlook',
  'worst',
  'sources',
  'pickoffs',
  'inventory',
  'style',
  'tickets',
  'rivals',
];

interface Measurement {
  draft: Profile | null;
  /** The playbook `draft` was measured for (it lags the editor by one measurement). */
  measuredPb: Playbook | null;
  base: Profile | null;
  pending: boolean;
  error: string | null;
}

/**
 * Measure the draft (and the version it is compared with) on the same hidden days,
 * in the background worker, shortly after every edit. Old results stay on screen
 * until new ones land, so charts move instead of blinking.
 */
function useMeasurement(
  levelId: string,
  draft: Playbook,
  base: Playbook | null,
  enabled: boolean,
): Measurement {
  const [m, setM] = useState<Measurement>({
    draft: null,
    measuredPb: null,
    base: null,
    pending: false,
    error: null,
  });
  const draftKey = useMemo(() => JSON.stringify(draft), [draft]);
  const baseKey = useMemo(() => (base ? JSON.stringify(base) : ''), [base]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by content, not identity
  useEffect(() => {
    if (!enabled) {
      setM((x) => ({ ...x, pending: false }));
      return;
    }
    let live = true;
    setM((x) => ({ ...x, pending: true, error: null }));
    const timer = setTimeout(async () => {
      try {
        const d = await labWorker().profile(levelId, draft);
        if (!live) return;
        setM((x) => ({ ...x, draft: d, measuredPb: draft }));
        const b = !base ? null : baseKey === draftKey ? d : await labWorker().profile(levelId, base);
        if (!live) return;
        setM((x) => ({ ...x, base: b, pending: false }));
      } catch (e) {
        if (live) setM((x) => ({ ...x, pending: false, error: (e as Error).message }));
      }
    }, 280);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [levelId, draftKey, baseKey, enabled]);
  // Never show another level's numbers.
  const same = (p: Profile | null) => (p && p.levelId === levelId ? p : null);
  return { ...m, draft: same(m.draft), base: same(m.base), measuredPb: same(m.draft) ? m.measuredPb : null };
}

const STATUS_WORD: Record<Status, string> = {
  good: 'on track',
  fix: 'off track',
  note: 'close',
  idle: 'not measured yet',
};

function Goals({
  lv,
  pb,
  measured,
  earned,
}: {
  lv: LevelDef;
  pb: Playbook;
  measured: Measured | null;
  earned: boolean[];
}) {
  return (
    <ol className="goals" aria-label="Stars for this level">
      {lv.stars.map((def, k) => {
        const f = forecastStar(def, lv, pb, measured ?? { days: [] });
        const got = earned[k] === true;
        return (
          <li key={def.label}>
            <Tip
              info={{
                title: got ? 'Star earned' : `Star ${k + 1}`,
                what: def.label,
                why:
                  f.status === 'idle'
                    ? undefined
                    : `Your draft right now: ${f.detail} (${STATUS_WORD[f.status]}).${
                        /^hidden/.test(def.kind)
                          ? ' Hidden-day stars are forecast from 20 practice days.'
                          : ''
                      }`,
              }}
            >
              <button type="button" className={`tip-btn goal goal-${f.status}${got ? ' earned' : ''}`}>
                <span className={`star${got ? ' on' : ''}`} aria-hidden="true">
                  ★
                </span>
                <span className="goal-label">{def.label}</span>
                <span className="goal-mark" role="img" aria-label={STATUS_WORD[f.status]}>
                  {f.status === 'good' ? '✓' : f.status === 'fix' ? '✕' : f.status === 'note' ? '~' : '·'}
                </span>
              </button>
            </Tip>
          </li>
        );
      })}
    </ol>
  );
}

export function Workshop() {
  const s = useStore();
  const lv = LEVEL_BY_ID.get(s.levelId)!;
  const pb = useDraft();
  const problems = useMemo(() => validate(pb, { tier: lv.tier, budget: lv.budget }), [pb, lv]);
  const used = nodeCount(pb);
  const selectedNode = s.selected ? (pb.nodes[s.selected] ?? null) : null;
  const versions = s.versions[s.levelId] ?? [];
  const lastRun = versions[versions.length - 1] ?? null;
  const base = lastRun ?? lv.starter;
  const baseName = lastRun ? 'your last run' : 'the starter bot';
  const m = useMeasurement(s.levelId, pb, base, problems.length === 0);
  const earned = s.progress[s.levelId] ?? [false, false, false];

  const readings = useMemo(
    () =>
      runTools(
        { level: lv, pb: m.measuredPb ?? pb, draft: m.draft, base: m.base, baseName },
        lv.rivals.length ? ANALYST : ANALYST.filter((id) => id !== 'rivals'),
      ),
    [lv, pb, m.draft, m.base, m.measuredPb, baseName],
  );
  const usage = useMemo(() => {
    if (!m.draft) return null;
    return new Map(Object.entries(m.draft.usage).map(([id, u]) => [id, u]));
  }, [m.draft]);
  const fixes = readings.filter((r) => r.status === 'fix').length;

  const [shareNote, setShareNote] = useState<string | null>(null);
  const copyCode = async () => {
    const code = await toShareCode(pb);
    try {
      await navigator.clipboard.writeText(code);
      setShareNote('Share code copied.');
    } catch {
      setShareNote(code);
    }
  };
  const importCode = async () => {
    const code = window.prompt('Paste a Tickerbots share code');
    if (!code) return;
    try {
      const next = await fromShareCode(code);
      if (next.cls !== lv.cls) throw new Error(`That bot is a ${next.cls}; this level needs a ${lv.cls}.`);
      s.setDraft(next);
      s.select(null);
      setShareNote('Imported.');
    } catch (e) {
      setShareNote((e as Error).message);
    }
  };

  const add = (n: Node) => {
    const [next, id] = addNode(pb, s.selected, n);
    s.setDraft(next);
    s.select(id);
  };
  const remove = (id: string) => {
    s.setDraft(removeNode(pb, id));
    s.select(null);
  };
  const onKey = (id: string, e: KeyboardEvent<HTMLButtonElement>) => {
    if (id === pb.root) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(id);
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      s.setDraft(moveNode(pb, id, -1));
    } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) {
      e.preventDefault();
      s.setDraft(moveNode(pb, id, 1));
    }
  };

  const run = async () => {
    s.setBusy('Running the session…');
    s.saveVersion(pb);
    try {
      const view = await simWorker().run(s.levelId, pb);
      s.setRun(view);
      s.go('arena');
      simWorker()
        .stars(s.levelId, pb, view.metrics)
        .then((r) => s.setRunStars(r.stars, r.days));
    } finally {
      s.setBusy(null);
    }
  };

  return (
    <div className="workshop board">
      <header className="mission">
        <div className="mission-id">
          <span className="level-badge num" aria-hidden="true">
            {lv.id.slice(1)}
          </span>
          <div className="mission-text">
            <h2>
              <span className="sr-only">Level {lv.id.slice(1)}: </span>
              {lv.title}
            </h2>
            <div className="mission-tags">
              <Tip
                info={{
                  title: 'The market',
                  what: `A practice market modelled on ${lv.scenario.modelledOn}.`,
                  why: lv.brief,
                }}
              >
                <button type="button" className="tip-btn chip-tag">
                  <strong>{lv.scenario.real.symbol}</strong> {shortDate(lv.scenario.real.date)}
                </button>
              </Tip>
              <Tip
                info={{
                  title: lv.cls === 'maker' ? 'Maker' : 'Scalper',
                  what:
                    lv.cls === 'maker'
                      ? 'Your bot is a market maker: it quotes both sides and earns the spread from traders who cross it.'
                      : 'Your bot is a scalper: it decides every tick and trades quickly, taking or posting.',
                }}
              >
                <button type="button" className="tip-btn chip-tag">
                  {lv.cls === 'maker' ? 'Maker' : 'Scalper'}
                </button>
              </Tip>
              {lv.rivals.map((id) => {
                const r = RIVAL_BY_ID.get(id)!;
                return (
                  <Tip
                    key={id}
                    info={{
                      title: r.name,
                      what: r.tell,
                      try: 'Read their playbook in the analyst column once you have a star here.',
                    }}
                  >
                    <button type="button" className="tip-btn chip-tag rival">
                      vs <strong>{r.name}</strong>
                    </button>
                  </Tip>
                );
              })}
              <InfoDot info={{ title: lv.title, what: lv.brief, why: lv.lesson }} label="Mission brief" />
            </div>
          </div>
        </div>
        <Goals lv={lv} pb={pb} measured={m.draft} earned={earned} />
        <div className="mission-run">
          <div className="slots-readout">
            <Slots used={used} budget={lv.budget} />
            <Tip
              info={{
                title: 'Slots',
                what: `Each ticket uses one slot. This level allows ${lv.budget}.`,
                why: 'Simple bots are easier to read and break less on new days.',
              }}
            >
              <button type="button" className={`tip-btn slots-text${used > lv.budget ? ' over' : ''}`}>
                {used} of {lv.budget} slots
              </button>
            </Tip>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-big run-btn"
            onClick={run}
            disabled={problems.length > 0 || !!s.busy}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
            </svg>
            {s.busy ?? 'Run session'}
          </button>
          {problems.length > 0 && (
            <p className="cant-run" role="status">
              Can’t run yet: {problems[0]!.msg}
              {problems.length > 1 ? ` (+${problems.length - 1} more)` : ''}
            </p>
          )}
        </div>
      </header>

      <Palette tier={lv.tier} cls={lv.cls} onAdd={add} />

      <section className="playbook" aria-label="Playbook">
        <div className="playbook-head">
          <h3>Playbook</h3>
          <p className="hint">
            Every <Term k="tick">tick</Term> your bot reads from Start, top to bottom, left to right. The
            first action it reaches is what it does.
          </p>
          <div className="row playbook-tools">
            <button type="button" className="btn btn-quiet" onClick={copyCode}>
              Copy share code
            </button>
            <button type="button" className="btn btn-quiet" onClick={importCode}>
              Import
            </button>
            <button type="button" className="btn btn-quiet" onClick={s.resetDraft}>
              Reset to starter
            </button>
          </div>
          {shareNote && (
            <p className="share-note" role="status">
              {shareNote}
            </p>
          )}
        </div>
        <div className="tree-pane">
          <TreeView pb={pb} selected={s.selected} onSelect={s.select} onKey={onKey} usage={usage} />
        </div>
      </section>

      <Inspector
        node={selectedNode}
        isRoot={s.selected === pb.root}
        tier={lv.tier}
        cls={lv.cls}
        onChange={(n) => s.selected && s.setDraft(updateNode(pb, s.selected, n))}
        onMove={(dir) => s.selected && s.setDraft(moveNode(pb, s.selected, dir))}
        onDelete={() => s.selected && remove(s.selected)}
      />

      <aside className="analyst" aria-label="Analyst">
        <div className="analyst-head">
          <h3>Analyst</h3>
          <span
            className={`measuring${m.pending || (!m.draft && problems.length === 0) ? ' on' : ''}`}
            role="status"
          >
            {problems.length > 0
              ? 'Fix the playbook to measure it'
              : m.pending || !m.draft
                ? 'Measuring on 20 hidden days…'
                : m.error
                  ? `Measurement failed: ${m.error}`
                  : fixes
                    ? `${fixes} thing${fixes > 1 ? 's' : ''} to fix`
                    : 'All clear'}
          </span>
        </div>
        <ToolStack readings={readings} pinned={['impact']} />
        <Scouting rivals={lv.rivals} unlocked={earned.some(Boolean)} />
      </aside>
    </div>
  );
}
