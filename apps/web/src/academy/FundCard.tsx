/**
 * What a fund lab has on test, beside its knobs: each bot's trade type and the news desk as sentences,
 * and the bots' rules for anyone who wants to read them. Whatever a knob turns carries a gold mark, so
 * a change that happens outside any playbook is still seen.
 */
import { LEVEL_BY_ID, levelBots } from '@tb/content';
import { type CSSProperties, useMemo, useState } from 'react';
import { Explain } from '../ui/Explain.tsx';
import { coinOf } from '../ui/market.ts';
import { fundFacts, knobFacts, knobRules, rulesOf } from './fund.ts';
import type { FundLesson } from './types.ts';

export function FundCard({ lesson, values }: { lesson: FundLesson; values: Record<string, number> }) {
  const level = LEVEL_BY_ID.get(lesson.levelId)!;
  const seats = levelBots(level);
  const fund = useMemo(() => lesson.fund(values), [lesson, values]);
  const turned = useMemo(() => knobFacts(lesson, level, values), [lesson, level, values]);
  const turnedRules = useMemo(() => knobRules(lesson, values), [lesson, values]);
  const facts = fundFacts(level, fund).filter((f) => !f.quiet || turned.has(f.key));
  const several = fund.bots.length > 1;
  const [open, setOpen] = useState(false);
  const inRules = turnedRules.some((ids) => ids.size > 0);
  // The key explains the gold mark, so it shows only while a mark is in view.
  const marked = facts.some((f) => turned.has(f.key)) || inRules;
  return (
    <section className="ac-fund" aria-label="The fund on test">
      <h2>The fund on test</h2>
      <dl className="ac-facts">
        {facts.map((f, k) => (
          <div key={f.key} className="ac-fact" data-knob={turned.has(f.key) || undefined}>
            {/* Facts about the same seat share one label. */}
            <dt className={facts[k - 1]?.label === f.label ? 'sr-only' : 'ac-fact-label'}>{f.label}</dt>
            <dd className="ac-fact-text">
              <Explain>{f.text}</Explain>
            </dd>
          </div>
        ))}
      </dl>
      <details className="ac-rules" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        {/* Closed, the summary carries the mark for the rules a knob changes inside. */}
        <summary data-knob={(inRules && !open) || undefined}>
          {several ? 'Read the bots’ rules' : 'Read the bot’s rules'}
        </summary>
        {fund.bots.map((b, k) => (
          <div className="ac-rule-set" key={seats[k]?.name ?? k}>
            {several && <h3>{seats[k]?.name}</h3>}
            <ol>
              {rulesOf(b.playbook, coinOf(level)).map((r) => (
                <li
                  key={r.id}
                  style={{ '--depth': r.depth } as CSSProperties}
                  data-knob={turnedRules[k]?.has(r.id) || undefined}
                >
                  <span className="ac-rule-kind">{r.kind}</span>
                  <span className="ac-rule-text">{r.text}</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
        <p className="ac-rule-key">
          Each tick a bot reads its rules from the top and does the first action it reaches.
        </p>
      </details>
      {marked && (
        <p className="ac-fund-key">
          <span className="ac-knob-mark" aria-hidden="true" /> Set by a knob
        </p>
      )}
    </section>
  );
}
