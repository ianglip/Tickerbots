/** Edit the selected ticket: sensor, comparison, value, or action parameters. */
import { coinsToLots } from '@tb/content';
import type { UnitClass } from '@tb/engine';
import {
  ACTION_BY_ID,
  ACTIONS,
  type ActNode,
  type IfNode,
  LOGIC_TIER,
  type Node,
  type Op,
  type SayNode,
  SENSOR_BY_ID,
  SENSORS,
  type SensorGroup,
  type SensorRef,
  UNIT_LABEL,
  type ValueUnit,
} from '@tb/playbook';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { partInfo } from '../analyst/glossary.ts';
import { type Coin, marketWords, sizeUnit } from '../ui/market.ts';
import { InfoDot, Tip, type TipInfo } from '../ui/Tip.tsx';
import { coinsOf, radioName, signalName } from './describe.ts';
import { argInfo, choiceInfo, fieldInfo, settingInfo, valueInfo } from './explain.ts';

const DECIMAL = /^-?\d+(\.\d{1,4})?$/;
const OPS: { op: Op; label: string; help: string }[] = [
  { op: '>', label: 'is above', help: 'Passes when the reading is higher than the value.' },
  { op: '>=', label: 'is at least', help: 'Passes when the reading is the value or higher.' },
  { op: '<', label: 'is below', help: 'Passes when the reading is lower than the value.' },
  { op: '<=', label: 'is at most', help: 'Passes when the reading is the value or lower.' },
  { op: '==', label: 'equals', help: 'Passes only when the reading is exactly the value.' },
  { op: '!=', label: 'is not', help: 'Passes when the reading is anything but the value.' },
];

function DecimalField(props: {
  label: string;
  value: string;
  unit?: string;
  /** The card that says what the number is. */
  info?: TipInfo | null;
  onCommit: (v: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  const ok = DECIMAL.test(text);
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <div className="row">
        <Tip info={props.info}>
          <input
            id={id}
            value={text}
            inputMode="decimal"
            aria-invalid={!ok}
            style={ok ? undefined : { borderColor: 'var(--ask)' }}
            onChange={(e) => {
              setText(e.target.value);
              if (DECIMAL.test(e.target.value)) props.onCommit(e.target.value);
            }}
          />
        </Tip>
        {props.unit && <span className="unit">{props.unit}</span>}
      </div>
    </div>
  );
}

/**
 * A list of choices. Pointing at the closed list explains the choice made, as a card; each entry in the
 * open list carries its explanation as a tooltip. (How a list looks, closed and open, is base.css's.)
 */
function Select<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string; help?: string }[];
  onChange: (v: T) => void;
  /** The card for the choice made. */
  info?: (value: T) => TipInfo | null;
}) {
  const id = useId();
  // A browser says a choice from the open list twice: `input`, then `change`. The card is put away on
  // the first (Tip), which draws the list again with the old choice before the second is heard: read
  // then, the list says nothing changed. So the choice is taken on whichever comes first.
  const take = (e: FormEvent<HTMLSelectElement>) => {
    const v = e.currentTarget.value as T;
    if (v !== props.value) props.onChange(v);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <Tip info={props.info?.(props.value)}>
        <select id={id} value={props.value} onInput={take} onChange={take}>
          {props.options.map((o) => (
            <option key={o.value} value={o.value} title={o.help}>
              {o.label}
            </option>
          ))}
        </select>
      </Tip>
    </div>
  );
}

/** The cards of a list whose setting has one: a line on each choice, and a card for the one chosen. */
function explained<T extends string>(
  info: ReturnType<typeof argInfo> | null,
  options: { value: T; label: string }[],
): Pick<Parameters<typeof Select<T>>[0], 'options' | 'info'> {
  return {
    options: options.map((o) => ({ ...o, help: info?.options?.[o.value] })),
    info: (v) => choiceInfo(info, v, options.find((o) => o.value === v)?.label ?? v),
  };
}

/** Choices that are readings or actions of the catalog, each explained by its glossary card. */
function partChoices(items: readonly { id: string; label: string }[], coin: Coin = null) {
  return items.map((x) => ({ value: x.id, label: x.label, help: partInfo(x.id, coin).what }));
}

/**
 * The unit beside a number field. On a coin level a distance is counted in price steps and a size in
 * coins; elsewhere it is the catalog's own label.
 */
function unitBeside(unit: ValueUnit, coin: Coin): string {
  if (coin && unit === 'cents') return 'steps';
  if (coin && unit === 'shares') return sizeUnit(coin);
  return UNIT_LABEL[unit];
}

/** A number of lots, shown and typed as coins on a coin level: the field and its card stay in coins. */
function coinField(coin: Coin, value: string, set: (v: string) => void) {
  return coin
    ? { value: coinsOf(coin, value), onCommit: (v: string) => set(String(coinsToLots(coin, Number(v)))) }
    : { value, onCommit: set };
}

function IntField(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  info?: TipInfo | null;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <Tip info={props.info}>
        <input
          id={id}
          type="number"
          min={props.min}
          max={props.max}
          value={props.value}
          onChange={(e) => {
            let v = Math.round(Number(e.target.value) || 0);
            if (props.min !== undefined) v = Math.max(props.min, v);
            if (props.max !== undefined) v = Math.min(props.max, v);
            props.onChange(v);
          }}
        />
      </Tip>
    </div>
  );
}

/** What a bot may read in this level: unlocked, and not behind a line this bot does not have. */
interface Kit {
  tier: number;
  deny: readonly SensorGroup[];
  /** The coin the level trades, or null on a stock level. */
  coin: Coin;
}

function readable(kit: Kit, keep?: string) {
  return SENSORS.filter((x) => (x.tier <= kit.tier && !kit.deny.includes(x.group)) || x.id === keep);
}

const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, k) => min + k);

/** The settings of one reading: its window, side, signal or channel. */
function SensorArgs({ sensor, onChange }: { sensor: SensorRef; onChange: (s: SensorRef) => void }) {
  const def = SENSOR_BY_ID.get(sensor.id);
  if (!def) return null;
  return (
    <>
      {def.args.map((spec) => {
        const v = sensor.a?.[spec.name] ?? spec.def;
        const set = (x: number) => onChange({ ...sensor, a: { ...sensor.a, [spec.name]: x } });
        const about = argInfo(spec.kind, spec.label);
        if (spec.kind === 'int') {
          return (
            <IntField
              key={spec.name}
              label={spec.label}
              value={v}
              min={spec.min}
              max={spec.max}
              info={about}
              onChange={set}
            />
          );
        }
        const opts =
          spec.kind === 'scope'
            ? [
                { value: '0', label: 'this unit' },
                { value: '1', label: 'whole fund' },
              ]
            : spec.kind === 'signal'
              ? range(spec.min, spec.max).map((ch) => ({ value: String(ch), label: signalName(ch) }))
              : spec.kind === 'radio'
                ? range(spec.min, spec.max).map((ch) => ({ value: String(ch), label: radioName(ch) }))
                : [
                    ...(spec.min === -1 && spec.def === 0 ? [{ value: '0', label: 'both sides' }] : []),
                    { value: '1', label: 'bids (buyers)' },
                    { value: '-1', label: 'asks (sellers)' },
                  ];
        return (
          <Select
            key={spec.name}
            label={spec.label}
            value={String(v)}
            {...explained(about, opts)}
            onChange={(x) => set(Number(x))}
          />
        );
      })}
    </>
  );
}

function IfEditor({ node, kit, onChange }: { node: IfNode; kit: Kit; onChange: (n: Node) => void }) {
  const def = SENSOR_BY_ID.get(node.s.id);
  const unit = def ? unitBeside(def.unit, kit.coin) : '';
  const versus = 'c' in node.rhs ? null : node.rhs;
  // A reading can only be weighed against one measured the same way: cents with cents, ticks with ticks.
  const peers = readable(kit, versus?.s.id).filter((x) => x.unit === def?.unit);
  return (
    <>
      <Select
        label="Sensor"
        value={node.s.id}
        options={partChoices(readable(kit, node.s.id), kit.coin)}
        info={(id) => partInfo(id, kit.coin)}
        onChange={(id) => {
          const next = SENSOR_BY_ID.get(id);
          // A different measure cannot keep the old comparison: start again from a plain number.
          const rhs = versus && next?.unit !== def?.unit ? { c: '0' } : node.rhs;
          onChange({ ...node, s: { id }, rhs });
        }}
      />
      {def && <InfoDot info={partInfo(def.id, kit.coin)} label={`About ${def.label}`} />}
      <SensorArgs sensor={node.s} onChange={(x) => onChange({ ...node, s: x })} />
      <Select
        label="Test"
        value={node.op}
        options={OPS.map((o) => ({ value: o.op, label: o.label, help: o.help }))}
        info={(op) => {
          const o = OPS.find((x) => x.op === op);
          return o ? { title: `Test: ${o.label}`, what: o.help } : null;
        }}
        onChange={(op) => onChange({ ...node, op })}
      />
      {(kit.tier >= LOGIC_TIER || versus) && def && (
        <Select
          label="Against"
          value={versus ? 'reading' : 'number'}
          options={[
            { value: 'number', label: 'a number' },
            { value: 'reading', label: 'another reading' },
          ]}
          info={() => fieldInfo('Against')}
          onChange={(x) => {
            // Start from a different reading when there is one: a reading against itself is always equal.
            const other = peers.find((p) => p.id !== def.id) ?? def;
            onChange({ ...node, rhs: x === 'number' ? { c: '0' } : { s: { id: other.id }, k: '1' } });
          }}
        />
      )}
      {versus ? (
        <>
          <Select
            label="Reading"
            value={versus.s.id}
            options={partChoices(peers, kit.coin)}
            info={(id) => partInfo(id, kit.coin)}
            onChange={(id) => onChange({ ...node, rhs: { ...versus, s: { id } } })}
          />
          <SensorArgs sensor={versus.s} onChange={(x) => onChange({ ...node, rhs: { ...versus, s: x } })} />
          <DecimalField
            label="Times"
            value={versus.k}
            unit="×"
            info={fieldInfo('Times')}
            onCommit={(k) => onChange({ ...node, rhs: { ...versus, k } })}
          />
        </>
      ) : (
        <DecimalField
          label="Value"
          {...(def?.unit === 'shares'
            ? coinField(kit.coin, 'c' in node.rhs ? node.rhs.c : '0', (c) =>
                onChange({ ...node, rhs: { c } }),
              )
            : {
                value: 'c' in node.rhs ? node.rhs.c : '0',
                onCommit: (c: string) => onChange({ ...node, rhs: { c } }),
              })}
          unit={unit}
          info={valueInfo(node.s, kit.coin)}
        />
      )}
      <Tip info={fieldInfo('Invert')}>
        <label className="invert">
          <input
            type="checkbox"
            checked={node.not === true}
            onChange={(e) => onChange({ ...node, not: e.target.checked })}
          />
          Invert
        </label>
      </Tip>
    </>
  );
}

/** What a bot says on the radio: a fixed number, or one of its readings times a factor. */
function SayEditor({ node, kit, onChange }: { node: SayNode; kit: Kit; onChange: (n: Node) => void }) {
  const reading = 'c' in node.v ? null : node.v;
  const first = readable(kit)[0];
  return (
    <>
      <Select
        label="Channel"
        value={String(node.chan)}
        options={range(0, 3).map((ch) => ({ value: String(ch), label: radioName(ch) }))}
        info={() => fieldInfo('Channel')}
        onChange={(x) => onChange({ ...node, chan: Number(x) })}
      />
      <InfoDot info={partInfo('say')} label="About saying something on the radio" />
      <Select
        label="Say"
        value={reading ? 'reading' : 'number'}
        options={[
          { value: 'number', label: 'a number' },
          ...(first || reading ? [{ value: 'reading', label: 'one of my readings' }] : []),
        ]}
        info={() => fieldInfo('Say')}
        onChange={(x) =>
          onChange({ ...node, v: x === 'number' || !first ? { c: 1 } : { s: { id: first.id }, k: '1' } })
        }
      />
      {reading ? (
        <>
          <Select
            label="Reading"
            value={reading.s.id}
            options={partChoices(readable(kit, reading.s.id), kit.coin)}
            info={(id) => partInfo(id, kit.coin)}
            onChange={(id) => onChange({ ...node, v: { ...reading, s: { id } } })}
          />
          <SensorArgs sensor={reading.s} onChange={(x) => onChange({ ...node, v: { ...reading, s: x } })} />
          <DecimalField
            label="Times"
            value={reading.k}
            unit="×"
            info={fieldInfo('Times')}
            onCommit={(k) => onChange({ ...node, v: { ...reading, k } })}
          />
        </>
      ) : (
        <IntField
          label="Number"
          value={'c' in node.v ? node.v.c : 0}
          min={-1_000_000}
          max={1_000_000}
          info={fieldInfo('Number')}
          onChange={(c) => onChange({ ...node, v: { c } })}
        />
      )}
    </>
  );
}

function ActEditor({
  node,
  tier,
  cls,
  cap,
  coin,
  onChange,
}: {
  node: ActNode;
  tier: number;
  cls: UnitClass;
  /** About how many shares the bot may hold: sizes are explained in shares of it. */
  cap: number | null;
  /** The coin the level trades: sizes are then coins, and distances price steps. */
  coin: Coin;
  onChange: (n: Node) => void;
}) {
  const def = ACTION_BY_ID.get(node.a);
  const actions = ACTIONS.filter((a) => (a.tier <= tier && a.classes.includes(cls)) || a.id === node.a);
  const param = (name: string) => node.p?.[name] ?? def?.params.find((p) => p.name === name)?.def ?? '';
  const setParam = (name: string, v: string) => onChange({ ...node, p: { ...node.p, [name]: v } });
  // A setting that opens in a later level is left out, and its default holds.
  const specs = (def?.params ?? []).filter((spec) => (spec.tier ?? 0) <= tier);
  return (
    <>
      <Select
        label="Action"
        value={node.a}
        options={partChoices(actions, coin)}
        info={(id) => partInfo(id, coin)}
        onChange={(a) =>
          onChange({
            kind: 'act',
            a,
            ...(node.note ? { note: node.note } : {}),
            ...(node.off ? { off: true } : {}),
          })
        }
      />
      {def && <InfoDot info={partInfo(def.id, coin)} label={`About ${def.label}`} />}
      {specs.map((spec) => {
        const about = settingInfo(node.a, spec.name, param(spec.name), param('unit'), cap, coin);
        const label = marketWords(spec.label, coin);
        if (spec.kind === 'side' || spec.kind === 'sideOrBoth') {
          return (
            <Select
              key={spec.name}
              label={label}
              value={param(spec.name)}
              {...explained(about, [
                ...(spec.kind === 'sideOrBoth' ? [{ value: 'both', label: 'both sides' }] : []),
                { value: 'buy', label: 'buy' },
                { value: 'sell', label: 'sell' },
              ])}
              onChange={(v) => setParam(spec.name, v)}
            />
          );
        }
        if (spec.kind === 'mode') {
          const opts = (spec.options ?? []).map((value, k) => ({
            value,
            // "Size in: shares" is the coin's ticker on a coin level.
            label: coin && value === 'shares' ? sizeUnit(coin) : (spec.optionLabels?.[k] ?? value),
          }));
          return (
            <Select
              key={spec.name}
              label={label}
              value={param(spec.name)}
              {...explained(about, opts)}
              onChange={(v) => setParam(spec.name, v)}
            />
          );
        }
        const counted = spec.sharesMax !== undefined && param('unit') === 'shares';
        const unit = counted
          ? coin
            ? sizeUnit(coin)
            : 'sh'
          : spec.unit === 'factor'
            ? '×'
            : spec.unit
              ? unitBeside(spec.unit, coin)
              : '';
        // A size counted in shares is shown and typed in coins on a coin level, and kept in lots.
        const field = counted
          ? coinField(coin, param(spec.name), (v) => setParam(spec.name, v))
          : { value: param(spec.name), onCommit: (v: string) => setParam(spec.name, v) };
        return <DecimalField key={spec.name} label={label} {...field} unit={unit} info={about} />;
      })}
    </>
  );
}

export interface InspectorProps {
  node: Node | null;
  isRoot: boolean;
  tier: number;
  cls: UnitClass;
  /** Groups of readings this bot has no line to. */
  deny?: readonly SensorGroup[];
  /** About how many shares this bot may hold on the level: sizes are explained in shares of it. */
  cap?: number | null;
  /** The coin a coin level trades: sizes are then coins, and distances price steps. Null on a stock level. */
  coin?: Coin;
  /** The bot's name: shown, and changed, when Start is selected. */
  botName?: string;
  onRename?: (name: string) => void;
  onChange: (n: Node) => void;
}

/** A line of text that is handed on as it is typed, and never while it is empty unless that is allowed. */
function TextField(props: {
  label: string;
  value: string;
  maxLength: number;
  placeholder?: string;
  wide?: boolean;
  allowEmpty?: boolean;
  info?: TipInfo | null;
  onCommit: (v: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  return (
    <div className={`field${props.wide ? ' field-wide' : ''}`}>
      <Tip info={props.info}>
        <label htmlFor={id}>{props.label}</label>
      </Tip>
      <input
        id={id}
        value={text}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          if (props.allowEmpty || e.target.value.trim() !== '') props.onCommit(e.target.value);
        }}
      />
    </div>
  );
}

const LEAD: Record<string, string> = { if: 'If', act: 'Do', chance: 'Chance', mem: 'Memory', say: 'Say' };
const NO_GROUPS: readonly SensorGroup[] = [];

export function Inspector({
  node,
  isRoot,
  tier,
  cls,
  deny = NO_GROUPS,
  cap = null,
  coin = null,
  botName,
  onRename,
  onChange,
}: InspectorProps) {
  const kit: Kit = { tier, deny, coin };
  if (node && isRoot && onRename) {
    return (
      <aside className="inspector kind-root" aria-label="Edit ticket">
        <span className="lead" aria-hidden="true">
          Start
        </span>
        <div className="sentence">
          <TextField label="Bot name" value={botName ?? ''} maxLength={60} wide onCommit={onRename} />
        </div>
      </aside>
    );
  }
  if (!node || isRoot) {
    return (
      <aside className="inspector empty-editor" aria-label="Edit ticket">
        <p>Select a ticket to edit it here.</p>
        <InfoDot
          label="How your bot decides"
          info={{
            title: 'How your bot decides',
            what: 'Every tick it reads the tree from Start, trying children left to right (the numbers on each ticket). A check that passes opens its branch; one that fails is skipped.',
            why: 'The first action it reaches is what it does this tick. If no action is reached, it holds and its waiting orders stay.',
            try: 'Right-click a ticket for everything it can do: move, mute, copy or delete it. The Delete key removes the selected ticket, and Alt with an arrow moves it.',
          }}
        />
      </aside>
    );
  }
  return (
    <aside className={`inspector kind-${node.kind}`} aria-label="Edit ticket">
      <span className="lead" aria-hidden="true">
        {LEAD[node.kind] ?? ''}
      </span>
      <div className="sentence">
        {node.kind === 'if' && <IfEditor node={node} kit={kit} onChange={onChange} />}
        {node.kind === 'say' && <SayEditor node={node} kit={kit} onChange={onChange} />}
        {node.kind === 'act' && (
          <ActEditor node={node} tier={tier} cls={cls} cap={cap} coin={coin} onChange={onChange} />
        )}
        {node.kind === 'chance' && (
          <DecimalField
            label="Chance to open this branch"
            value={node.p}
            unit="%"
            info={fieldInfo('Chance')}
            onCommit={(p) => onChange({ ...node, p })}
          />
        )}
        {node.kind === 'mem' && (
          <>
            <Select
              label="Memory"
              value={node.scope}
              options={[
                { value: 'unit', label: 'this unit' },
                { value: 'fund', label: 'whole fund' },
              ]}
              info={() => fieldInfo('Memory')}
              onChange={(scope) => onChange({ ...node, scope })}
            />
            <IntField
              label="Slot (0–7)"
              value={node.slot}
              min={0}
              max={7}
              info={fieldInfo('Slot')}
              onChange={(slot) => onChange({ ...node, slot })}
            />
            <Select
              label="Operation"
              value={node.op}
              options={[
                { value: 'add', label: 'add' },
                { value: 'set', label: 'set to' },
              ]}
              info={() => fieldInfo('Operation')}
              onChange={(op) => onChange({ ...node, op })}
            />
            <IntField
              label="Value"
              value={node.v}
              info={fieldInfo('MemoryValue')}
              onChange={(v) => onChange({ ...node, v })}
            />
          </>
        )}
        {node.kind !== 'root' && (
          <TextField
            label="Note"
            value={node.note ?? ''}
            maxLength={200}
            placeholder="what this ticket is for"
            wide
            allowEmpty
            info={fieldInfo('Note')}
            onCommit={(text) => {
              const { note: _old, ...rest } = node;
              onChange(text === '' ? (rest as Node) : ({ ...node, note: text } as Node));
            }}
          />
        )}
      </div>
    </aside>
  );
}
