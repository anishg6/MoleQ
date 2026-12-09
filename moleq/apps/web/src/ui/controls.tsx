/** Shared accessible controls built on design tokens. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** Numeric input that commits on Enter/blur only (never on each keystroke) and shows its unit. */
export function NumberField({ label, value, unit, onCommit, step = 0.01, min, max, integer, testId, disabled, hideLabel }: {
  label: string; value: number; unit?: string; onCommit: (v: number) => void; step?: number; min?: number; max?: number;
  integer?: boolean; testId?: string; disabled?: boolean; hideLabel?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [invalid, setInvalid] = useState(false);
  const lastCommitted = useRef<number | null>(null);
  useEffect(() => { setText(String(value)); setInvalid(false); lastCommitted.current = null; }, [value]);
  const commit = () => {
    const v = Number(text.trim());
    const bad = text.trim() === '' || !Number.isFinite(v) || (integer && !Number.isInteger(v)) || (min !== undefined && v < min) || (max !== undefined && v > max);
    setInvalid(bad);
    if (bad) return;
    // Enter commits and then blurs: never commit the same edit twice before the prop updates.
    if (v !== value && v !== lastCommitted.current) { lastCommitted.current = v; onCommit(v); }
  };
  return (
    <label className="field" htmlFor={id}>
      <span className={hideLabel ? 'sr-only' : undefined}>{label}</span>
      <span className="unit-input">
        <input
          id={id} className="input num mono" inputMode="decimal" value={text} step={step} disabled={disabled}
          aria-invalid={invalid} data-testid={testId}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
            if (e.key === 'Escape') { setText(String(value)); setInvalid(false); (e.target as HTMLInputElement).blur(); }
            e.stopPropagation();
          }}
        />
        {unit && <span className="unit">{unit}</span>}
      </span>
    </label>
  );
}

export function Section({ title, children, aside, testId }: { title: ReactNode; children: ReactNode; aside?: ReactNode; testId?: string }) {
  return (
    <section className="section" data-testid={testId}>
      <h2>{title}{aside && <span style={{ marginLeft: 'auto', textTransform: 'none', letterSpacing: 0 }}>{aside}</span>}</h2>
      {children}
    </section>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; disabled?: boolean; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} disabled={o.disabled} title={o.title} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Callout({ level, children, testId }: { level: 'info' | 'warning' | 'error' | 'success'; children: ReactNode; testId?: string }) {
  return <div className={`callout ${level}`} role={level === 'error' ? 'alert' : 'status'} data-testid={testId}>{children}</div>;
}

export function Dialog({ title, children, footer, onClose, testId }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; testId?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} data-testid={testId}>
        <header>{title}<button className="icon-btn" aria-label="Close" onClick={onClose}>✕</button></header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function download(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
