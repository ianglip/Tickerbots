/** Edit the selected ticket: sensor, comparison, value, or action parameters. */
import type { UnitClass } from '@tb/engine';
import {
  ACTION_BY_ID,
  ACTIONS,
  type ActNode,
  type IfNode,
  type Node,
  type Op,
  SENSOR_BY_ID,
  SENSORS,
  UNIT_LABEL,
} from '@tb/playbook';
import { useEffect, useId, useState } from 'react';
import { partInfo } from '../analyst/glossary.ts';
import { InfoDot } from '../ui/Tip.tsx';

const DECIMAL = /^-?\d+(\.\d{1,4})?$/;
const OPS: { op: Op; label: string }[] = [
  { op: '>', label: 'is above' },
  { op: '>=', label: 'is at least' },
  { op: '<', label: 'is below' },
  { op: '<=', label: 'is at most' },
  { op: '==', label: 'equals' },
  { op: '!=', label: 'is not' },
];

function DecimalField(props: { label: string; value: string; unit?: string; onCommit: (v: string) => void }) {
  const id = useId();
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  const ok = DECIMAL.test(text);
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <div className="row">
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
        {props.unit && <span className="unit">{props.unit}</span>}
      </div>
    </div>
  );
}

function Select<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function IntField(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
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
    </div>
  );
}

function IfEditor({ node, tier, onChange }: { node: IfNode; tier: number; onChange: (n: Node) => void }) {
  const def = SENSOR_BY_ID.get(node.s.id);
  const sensors = SENSORS.filter((s) => s.tier <= tier || s.id === node.s.id);
  const unit = def ? UNIT_LABEL[def.unit] : '';
  return (
    <>
      <Select
        label="Sensor"
        value={node.s.id}
        options={sensors.map((s) => ({ value: s.id, label: s.label }))}
        onChange={(id) => onChange({ ...node, s: { id } })}
      />
      {def && <InfoDot info={partInfo(def.id)} label={`About ${def.label}`} />}
      {def?.args.map((spec) => {
        const v = node.s.a?.[spec.name] ?? spec.def;
        if (spec.kind === 'side' || spec.kind === 'scope') {
          const opts =
            spec.kind === 'scope'
              ? [
                  { value: '0', label: 'this unit' },
                  { value: '1', label: 'whole fund' },
                ]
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
              options={opts}
              onChange={(x) =>
                onChange({ ...node, s: { ...node.s, a: { ...node.s.a, [spec.name]: Number(x) } } })
              }
            />
          );
        }
        return (
          <IntField
            key={spec.name}
            label={spec.label}
            value={v}
            min={spec.min}
            max={spec.max}
            onChange={(x) => onChange({ ...node, s: { ...node.s, a: { ...node.s.a, [spec.name]: x } } })}
          />
        );
      })}
      <Select
        label="Test"
        value={node.op}
        options={OPS.map((o) => ({ value: o.op, label: o.label }))}
        onChange={(op) => onChange({ ...node, op })}
      />
      {'c' in node.rhs ? (
        <DecimalField
          label="Value"
          value={node.rhs.c}
          unit={unit}
          onCommit={(c) => onChange({ ...node, rhs: { c } })}
        />
      ) : (
        <p className="field-note">compared with another sensor × a factor</p>
      )}
      <label className="invert">
        <input
          type="checkbox"
          checked={node.not === true}
          onChange={(e) => onChange({ ...node, not: e.target.checked })}
        />
        Invert
      </label>
    </>
  );
}

function ActEditor({
  node,
  tier,
  cls,
  onChange,
}: {
  node: ActNode;
  tier: number;
  cls: UnitClass;
  onChange: (n: Node) => void;
}) {
  const def = ACTION_BY_ID.get(node.a);
  const actions = ACTIONS.filter((a) => (a.tier <= tier && a.classes.includes(cls)) || a.id === node.a);
  const param = (name: string) => node.p?.[name] ?? def?.params.find((p) => p.name === name)?.def ?? '';
  const setParam = (name: string, v: string) => onChange({ ...node, p: { ...node.p, [name]: v } });
  return (
    <>
      <Select
        label="Action"
        value={node.a}
        options={actions.map((a) => ({ value: a.id, label: a.label }))}
        onChange={(a) => onChange({ kind: 'act', a })}
      />
      {def && <InfoDot info={partInfo(def.id)} label={`About ${def.label}`} />}
      {def?.params.map((spec) => {
        if (spec.kind === 'side' || spec.kind === 'sideOrBoth') {
          return (
            <Select
              key={spec.name}
              label={spec.label}
              value={param(spec.name)}
              options={[
                ...(spec.kind === 'sideOrBoth' ? [{ value: 'both', label: 'both sides' }] : []),
                { value: 'buy', label: 'buy' },
                { value: 'sell', label: 'sell' },
              ]}
              onChange={(v) => setParam(spec.name, v)}
            />
          );
        }
        if (spec.kind === 'mode') {
          const opts = (spec.options ?? []).map((value, k) => ({
            value,
            label: spec.optionLabels?.[k] ?? value,
          }));
          return (
            <Select
              key={spec.name}
              label={spec.label}
              value={param(spec.name)}
              options={opts}
              onChange={(v) => setParam(spec.name, v)}
            />
          );
        }
        const unit = spec.unit === 'factor' ? '×' : spec.unit ? UNIT_LABEL[spec.unit] : '';
        return (
          <DecimalField
            key={spec.name}
            label={spec.label}
            value={param(spec.name)}
            unit={unit}
            onCommit={(v) => setParam(spec.name, v)}
          />
        );
      })}
    </>
  );
}

export interface InspectorProps {
  node: Node | null;
  isRoot: boolean;
  tier: number;
  cls: UnitClass;
  onChange: (n: Node) => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}

const LEAD: Record<string, string> = { if: 'If', act: 'Do', chance: 'Chance', mem: 'Memory' };

export function Inspector({ node, isRoot, tier, cls, onChange, onMove, onDelete }: InspectorProps) {
  if (!node || isRoot) {
    return (
      <aside className="inspector empty-editor" aria-label="Edit ticket">
        <p>
          Pick a ticket to edit it here, or add a part from the left. New tickets go under the selected
          ticket.
        </p>
        <InfoDot
          label="How your bot decides"
          info={{
            title: 'How your bot decides',
            what: 'Every tick it reads the tree from Start, trying children left to right (the numbers on each ticket). A check that passes opens its branch; one that fails is skipped.',
            why: 'The first action it reaches is what it does this tick. If no action is reached, it holds and its waiting orders stay.',
            try: 'Keyboard: Delete removes the selected ticket, Alt+arrows reorder it.',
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
        {node.kind === 'if' && <IfEditor node={node} tier={tier} onChange={onChange} />}
        {node.kind === 'act' && <ActEditor node={node} tier={tier} cls={cls} onChange={onChange} />}
        {node.kind === 'chance' && (
          <DecimalField
            label="Chance to open this branch"
            value={node.p}
            unit="%"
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
              onChange={(scope) => onChange({ ...node, scope })}
            />
            <IntField
              label="Slot (0–7)"
              value={node.slot}
              min={0}
              max={7}
              onChange={(slot) => onChange({ ...node, slot })}
            />
            <Select
              label="Operation"
              value={node.op}
              options={[
                { value: 'add', label: 'add' },
                { value: 'set', label: 'set to' },
              ]}
              onChange={(op) => onChange({ ...node, op })}
            />
            <IntField label="Value" value={node.v} onChange={(v) => onChange({ ...node, v })} />
          </>
        )}
      </div>
      <div className="editor-actions">
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => onMove(-1)}
          aria-keyshortcuts="Alt+ArrowUp"
          title="Move earlier (Alt+↑)"
        >
          Move earlier
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => onMove(1)}
          aria-keyshortcuts="Alt+ArrowDown"
          title="Move later (Alt+↓)"
        >
          Move later
        </button>
        <button type="button" className="btn btn-quiet danger" onClick={onDelete} aria-keyshortcuts="Delete">
          Delete
        </button>
      </div>
    </aside>
  );
}
