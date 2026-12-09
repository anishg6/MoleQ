import { useState } from 'react';
import type { Role } from '../../app/activeSpace';
import { fmtEnergy } from '../../app/format';
import { useStore, workflowStatus } from '../../app/store';
import { Segmented } from '../../ui/controls';
import { CanonicalType } from './OrbitalTypes';

export function OrbitalTable() {
  const s = useStore();
  const wf = workflowStatus(s);
  const [q, setQ] = useState('');
  const scf = wf.scf;
  if (!scf) return <div className="empty">No SCF result. Go to <strong>Orbitals → Calculate orbitals</strong>.</div>;
  const ev = s.caps?.constants.hartreeToEv ?? null;
  // Orbital types come with the heatmap of this result (the localized orbitals they are expressed in).
  const heat = !wf.scfStale && s.heatmap?.scfId === scf.id ? s.heatmap : null;
  const types = new Map((heat?.data?.canonical ?? []).map((c) => [c.orbitalId, c]));
  const rows = [...scf.orbitals].reverse().filter((o) => !q
    || `mo ${o.spatialIndex} ${o.character.map((c) => c.ao).join(' ')} ${types.get(o.id)?.label ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const roleOf = (id: string): Role | undefined => s.roles[id];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <div className="table-toolbar">
        <input className="input" style={{ maxWidth: 220 }} placeholder="Filter (e.g. 2pz, π*, n)" aria-label="Filter orbitals" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <Segmented label="Energy unit" value={s.energyUnit} onChange={s.setEnergyUnit} options={[{ value: 'Ha', label: 'Ha' }, { value: 'eV', label: 'eV', disabled: !ev, title: s.caps?.constants.source }]} />
        {wf.scfStale && <span className="badge warning">stale — roles locked</span>}
        <span className="muted" style={{ fontSize: 'var(--text-xs)', marginLeft: 'auto' }}>Type: share of each localized orbital type (σ, π, lone pair n, core; σ*, π* antibonding, empty) in the orbital. Character: Mulliken gross AO populations (approximate, basis-dependent). IDs scoped to result {scf.id}.</span>
      </div>
      <div className="table-wrap">
        <table className="data" data-testid="orbital-table">
          <thead><tr><th>MO</th><th className="num">Energy ({s.energyUnit})</th><th className="num">Occ.</th><th title="Share of each localized orbital type in this orbital (from the IBO analysis of this result)">Type</th><th>Dominant AO character</th><th>Role</th><th>3D view</th></tr></thead>
          <tbody>
            {rows.map((o) => {
              const r = roleOf(o.id);
              const tag = o.spatialIndex === scf.homoIndex ? 'HOMO' : o.spatialIndex === scf.lumoIndex ? 'LUMO' : '';
              return (
                <tr key={o.id} data-testid={`mo-row-${o.spatialIndex}`} aria-selected={s.shownOrbitalId === o.id}>
                  <td className="mono">{o.spatialIndex} {tag && <span className="badge info">{tag}</span>}</td>
                  <td className="num mono">{fmtEnergy(o.energy, s.energyUnit, ev, s.energyUnit === 'Ha' ? 6 : 4)}</td>
                  <td className="num mono">{o.occupation}</td>
                  <td data-testid={`mo-type-${o.spatialIndex}`}>{types.has(o.id) ? <CanonicalType comp={types.get(o.id)} /> : <span className="muted">{heat?.loading ? '…' : '—'}</span>}</td>
                  <td className="mono" style={{ fontSize: 'var(--text-xs)' }}>{o.character.map((c) => `${c.ao} ${(c.weight * 100).toFixed(0)}%`).join(' · ')}</td>
                  <td>
                    <Segmented<Role> label={`Role of MO ${o.spatialIndex}`} value={r ?? ('' as Role)} onChange={(v) => s.setRole(o.id, v)} options={[
                      { value: 'frozen', label: 'Frozen', disabled: o.occupation !== 2 || wf.scfStale, title: o.occupation !== 2 ? 'Only doubly occupied orbitals can be frozen' : undefined },
                      { value: 'active', label: 'Active', disabled: wf.scfStale },
                      { value: 'excluded', label: 'Excluded', disabled: o.occupation !== 0 || wf.scfStale, title: o.occupation !== 0 ? 'Only empty orbitals can be excluded' : undefined },
                    ]} />
                  </td>
                  <td><button className="btn sm" disabled={wf.scfStale}
                    title={wf.scfStale ? 'Orbitals are only shown for the current geometry' : 'Show this orbital in the Orbitals step: |ψ|², red where ψ ≥ 0 and blue where ψ < 0'}
                    onClick={() => void s.showOrbital(s.shownOrbitalId === o.id ? null : o.id)} data-testid={`show-mo-${o.spatialIndex}`}>{s.shownOrbitalId === o.id ? 'Hide' : 'Show'}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
