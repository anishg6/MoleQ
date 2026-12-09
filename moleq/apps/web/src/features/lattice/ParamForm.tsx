/** Fields for a lattice template's parameters. Every field commits on Enter or when it loses focus, never per keystroke. */
import { useEffect, useId, useRef, useState } from 'react';
import {
  elementFromSymbol, elementName, elementSymbol, latticeElement, latticeElementColor, latticeElementColorName,
  type ParamSpec, type ParamValue, type Params,
} from '@moleq/lattice';
import { NumberField } from '../../ui/controls';

export interface ParamProblem { readonly key: string | null; readonly message: string }

export function ParamForm({ specs, values, onChange, problem, testPrefix }: {
  specs: readonly ParamSpec[]; values: Params; onChange(key: string, v: ParamValue): void; problem: ParamProblem | null; testPrefix: string;
}) {
  return (
    <div className="param-grid">
      {specs.map((s) => {
        const v = values[s.key];
        const err = problem && problem.key === s.key ? <span className="param-error" role="alert" data-testid={`${testPrefix}-error-${s.key}`}>{problem.message}</span> : null;
        const testId = `${testPrefix}-${s.key}`;
        switch (s.kind) {
          case 'number':
            return (
              <div key={s.key} className="param" title={rangeHelp(s)}>
                <NumberField label={s.label} unit={s.unit || undefined} value={typeof v === 'number' ? v : NaN} step={s.step} min={s.min} max={s.max}
                  {...(s.integer ? { integer: true } : {})} onCommit={(x) => onChange(s.key, x)} testId={testId} />
                {err}
              </div>
            );
          case 'element':
            return <div key={s.key} className="param" title={s.help}><ElementField label={s.label} value={typeof v === 'number' ? v : 1} onCommit={(z) => onChange(s.key, z)} testId={testId} />{err}</div>;
          case 'choice':
            return (
              <label key={s.key} className="field param wide" title={s.help}>{s.label}
                <select className="select" value={String(v)} onChange={(e) => onChange(s.key, e.target.value)} data-testid={testId}>
                  {s.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {err}
              </label>
            );
          case 'boolean':
            return (
              <div key={s.key} className="param wide" title={s.help}>
                <label className="check"><input type="checkbox" checked={v === true} onChange={(e) => onChange(s.key, e.target.checked)} data-testid={testId} /> {s.label}</label>
                {err}
              </div>
            );
          case 'text':
            return <div key={s.key} className="param wide"><TextField spec={s} value={typeof v === 'string' ? v : ''} onCommit={(x) => onChange(s.key, x)} testId={testId} />{err}</div>;
        }
      })}
    </div>
  );
}

function rangeHelp(s: Extract<ParamSpec, { kind: 'number' }>): string {
  const u = s.unit === '' ? '' : s.unit === '°' || s.unit === '%' ? s.unit : ` ${s.unit}`;
  return `${s.help ? `${s.help}\n` : ''}${s.integer ? 'Whole number, ' : ''}${s.min}${u} to ${s.max}${u}.`;
}

/** An element by symbol ("Fe") or atomic number, from the full periodic table (Z 1–103). */
export function ElementField({ label, value, onCommit, testId }: { label: string; value: number; onCommit(z: number): void; testId: string }) {
  const id = useId();
  const [text, setText] = useState(elementSymbol(value));
  const [invalid, setInvalid] = useState(false);
  // Enter commits and then blurs before the new value arrives: never commit the same edit twice.
  const lastCommitted = useRef<number | null>(null);
  useEffect(() => { setText(elementSymbol(value)); setInvalid(false); lastCommitted.current = null; }, [value]);
  const commit = () => {
    const t = text.trim();
    const e = elementFromSymbol(t) ?? (/^\d+$/.test(t) ? latticeElement(Number(t)) : undefined);
    setInvalid(!e);
    if (e && e.z !== value && e.z !== lastCommitted.current) { lastCommitted.current = e.z; onCommit(e.z); }
    if (e) setText(e.symbol);
  };
  return (
    <label className="field" htmlFor={id}>{label}
      <span className="element-input">
        <span className="swatch" style={{ background: latticeElementColor(value) }} title={latticeElementColorName(value)} aria-hidden="true" />
        <input id={id} className="input mono" value={text} maxLength={3} aria-invalid={invalid} data-testid={testId}
          aria-describedby={`${id}-name`} onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
            if (e.key === 'Escape') { setText(elementSymbol(value)); setInvalid(false); (e.target as HTMLInputElement).blur(); }
          }} />
        <span id={`${id}-name`} className="muted element-name">{invalid ? 'unknown symbol' : elementName(value)}</span>
      </span>
    </label>
  );
}

function TextField({ spec, value, onCommit, testId }: { spec: Extract<ParamSpec, { kind: 'text' }>; value: string; onCommit(v: string): void; testId: string }) {
  const id = useId();
  const [text, setText] = useState(value);
  const lastCommitted = useRef<string | null>(null);
  useEffect(() => { setText(value); lastCommitted.current = null; }, [value]);
  const dirty = text !== value && text !== lastCommitted.current;
  const commit = () => { if (dirty) { lastCommitted.current = text; onCommit(text); } };
  return (
    <label className="field" htmlFor={id} title={spec.help}>{spec.label}
      <textarea id={id} className="input mono" rows={spec.rows} maxLength={spec.maxLength} value={text} spellCheck={false} data-testid={testId}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); } }} />
      {spec.help && <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{spec.help} Applied when the field loses focus (or ⌘/Ctrl+Enter).</span>}
    </label>
  );
}
