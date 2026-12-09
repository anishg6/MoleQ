import { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { FermionicTerm, PauliTerm } from '@moleq/compute-spec';
import { fmtCoef } from '../../app/format';
import { useStore, workflowStatus } from '../../app/store';
import { Segmented } from '../../ui/controls';

const fermionLabel = (t: FermionicTerm) => t.operators.length === 0 ? 'I' : t.operators.map((o) => (o.action === 'create' ? `a†${sub(o.mode)}` : `a${sub(o.mode)}`)).join(' ');
const pauliLabel = (t: PauliTerm) => t.factors.length === 0 ? 'I' : t.factors.map((f) => `${f.pauli}${sub(f.qubit)}`).join(' ');
const SUB = '₀₁₂₃₄₅₆₇₈₉';
function sub(n: number) { return String(n).split('').map((d) => SUB[Number(d)]).join(''); }
const plain = (s: string) => s.replace(/[₀-₉]/g, (c) => String(SUB.indexOf(c))).replace('†', '^');

export function TermTable() {
  const s = useStore();
  const wf = workflowStatus(s);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'canonical' | 'magnitude'>('canonical');
  const parentRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const page = s.terms?.page;
    if (!page) return [];
    const all = (page.terms as (FermionicTerm | PauliTerm)[]).map((t, i) => {
      const label = page.representation === 'pauli' ? pauliLabel(t as PauliTerm) : fermionLabel(t as FermionicTerm);
      return { i, label, order: 'factors' in t ? t.factors.length : t.operators.length, re: t.coefficient.re, im: t.coefficient.im };
    });
    const needle = q.trim().toLowerCase();
    const filtered = needle ? all.filter((r) => r.label.toLowerCase().includes(needle) || plain(r.label).toLowerCase().includes(needle)) : all;
    return sort === 'magnitude' ? [...filtered].sort((a, b) => Math.hypot(b.re, b.im) - Math.hypot(a.re, a.im)) : filtered;
  }, [s.terms?.page, q, sort]);
  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => parentRef.current, estimateSize: () => 28, overscan: 20 });

  if (!wf.ham) return <div className="empty">No Hamiltonian yet. Choose an active space in <strong>Orbitals</strong>, then <strong>Generate Hamiltonian</strong>.</div>;
  const rep = s.terms?.rep ?? 'pauli';
  const cols = '70px 1fr 260px 110px';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }} data-testid="term-table">
      <div className="table-toolbar">
        <Segmented label="Representation" value={rep} onChange={(r) => void s.loadTerms(r)} options={[{ value: 'pauli', label: `Pauli (JW) · ${wf.ham.pauli.termCount}` }, { value: 'fermionic', label: `Fermionic · ${wf.ham.fermionic.termCount}` }]} />
        <input className="input" style={{ maxWidth: 240 }} placeholder={rep === 'pauli' ? 'Filter, e.g. Z0 or X2' : 'Filter, e.g. a†0 or 3^'} aria-label="Filter terms" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} data-testid="term-filter" />
        <Segmented label="Sort" value={sort} onChange={setSort} options={[{ value: 'canonical', label: 'Canonical order' }, { value: 'magnitude', label: '|coefficient| ↓' }]} />
        <span className="muted" style={{ fontSize: 'var(--text-xs)', marginLeft: 'auto' }} data-testid="term-count">{rows.length} shown · {wf.ham.activeSpace.label} · {wf.ham.nQubits} qubits · Hartree</span>
      </div>
      {s.terms?.loading && <div className="empty">Loading terms…</div>}
      {s.terms?.error && <div className="empty" role="alert">Could not load terms: {s.terms.error}</div>}
      {s.terms?.page && (
        <div className="vtable" ref={parentRef}>
          <div className="vhead" style={{ gridTemplateColumns: cols }}><span>#</span><span>{rep === 'pauli' ? 'Pauli string (sparse, ascending qubit)' : 'Operator (left-to-right product)'}</span><span style={{ textAlign: 'right' }}>Coefficient (Ha)</span><span style={{ textAlign: 'right' }}>Order</span></div>
          <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
            {virt.getVirtualItems().map((v) => {
              const r = rows[v.index]!;
              return (
                <div key={v.key} className="vrow" style={{ top: v.start, height: v.size, gridTemplateColumns: cols }} data-testid="term-row">
                  <span className="muted mono">{r.i}</span>
                  <span className="mono">{r.label}</span>
                  <span className="mono" style={{ textAlign: 'right' }}>{fmtCoef(r.re, r.im)}</span>
                  <span className="mono muted" style={{ textAlign: 'right' }}>{r.order === 0 ? 'identity' : r.order}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
