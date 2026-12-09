/**
 * Inspector for the selected lattice (lazy): name, size in cells, position and orientation, template parameters
 * (regenerate), sticks, the selected atom (replace or remove it), source and terms. Every change is one command.
 */
import { useMemo, useState } from 'react';
import {
  MAX_BOND_CUTOFF, MAX_LATTICE_ATOMS, axisAngle, cellBounds, cellCount, documentLatticeAtomCount, extendCells, latticeAtomCount,
  latticeCenter, latticePoint, latticesOf, mintIds, parseSiteKey, pruneSiteEdits, rotateLattice, type LatticeEntity, type Vec3,
} from '@moleq/kernel';
import { elementSymbol, regenerateLattice, type ParamValue, type Params } from '@moleq/lattice';
import { useStore } from '../../app/store';
import { NumberField, Section, Segmented } from '../../ui/controls';
import { CellFacts, InfoLines, SourceFacts } from './LatticeFacts';
import { ElementField, ParamForm } from './ParamForm';
import { generate, useLatticeCatalog } from './useLatticeCatalog';

const AXES = ['a₁', 'a₂', 'a₃'] as const;
const XYZ = ['x', 'y', 'z'] as const;
const UNIT: Record<'x' | 'y' | 'z', Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const st = () => useStore.getState();
const plural = (n: number, w: string) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;

export default function LatticeInspector() {
  const sel = useStore((s) => s.latticeSelection);
  const doc = useStore((s) => s.doc);
  const l = sel ? latticesOf(doc).find((x) => x.id === sel.latticeId) : undefined;
  if (!sel || !l) return null;
  return (
    <div data-testid="lattice-inspector">
      {sel.site && <SiteSection key={sel.site} l={l} site={sel.site} />}
      <LatticeSection key={l.id} l={l} />
    </div>
  );
}

/* ------------------------------------------------------------ the lattice */

function LatticeSection({ l }: { l: LatticeEntity }) {
  const workspace = useStore((s) => s.workspace);
  const editable = workspace === 'build';
  const atoms = latticeAtomCount(l);
  const b = cellBounds(l.cells);
  const edits = l.vacancies.length + Object.keys(l.substitutions).length;
  const update = (next: LatticeEntity, label: string) => st().updateLattice(next, label);
  return (
    <Section title={`Lattice · ${l.id}`} testId="lattice-section">
      <div className="stack">
        <label className="field">Name
          <input className="input" defaultValue={l.name} key={l.name} maxLength={200} aria-label="Lattice name" data-testid="lattice-name" disabled={!editable}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) update({ ...l, name: v }, `Rename lattice ${l.name} to ${v}`); }} />
        </label>
        <dl className="kv">
          <dt>Atoms</dt><dd data-testid="lattice-atoms">{atoms.toLocaleString('en-US')}</dd>
          <dt>Cells</dt><dd data-testid="lattice-cells">{cellCount(l.cells).toLocaleString('en-US')}</dd>
          {b && <><dt>Cell range</dt><dd>({b.min.join(', ')}) … ({b.max.join(', ')})</dd></>}
          {edits > 0 && <><dt>Edited atoms</dt><dd>{plural(l.vacancies.length, 'removed')} · {plural(Object.keys(l.substitutions).length, 'replaced')}</dd></>}
        </dl>
        <CellFacts cell={l.cell} periodic={l.periodic} sites={l.sites} />
        {editable && <SizeControls l={l} />}
        {editable && <PlacementControls l={l} />}
        <TemplateControls key={JSON.stringify(l.template)} l={l} editable={editable} />
        {editable && (
          <NumberField label="Sticks between atoms closer than" unit="Å" value={l.bondCutoff} min={0} max={MAX_BOND_CUTOFF} step={0.05} testId="lattice-cutoff"
            onCommit={(v) => update({ ...l, bondCutoff: v }, `Set stick cutoff of ${l.name} to ${v} Å`)} />
        )}
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>Sticks are a drawing aid between nearby atoms, not chemical bonds.</p>
        {editable && edits > 0 && (
          <button className="btn sm" onClick={() => update({ ...l, vacancies: [], substitutions: {} }, `Restore ${plural(edits, 'edited atom')} of ${l.name}`)} data-testid="lattice-clear-edits">
            Restore removed and replaced atoms
          </button>
        )}
        {editable && (
          <div className="row wrap">
            <button className="btn sm" onClick={() => duplicate(l)} data-testid="lattice-duplicate">Duplicate</button>
            <button className="btn sm danger" onClick={() => st().removeLattice(l.id)} data-testid="lattice-delete">Delete lattice</button>
          </div>
        )}
      </div>
    </Section>
  );
}

/** Cells along each periodic axis: changing a count adds or removes layers at the + face, like dragging its handle. */
function SizeControls({ l }: { l: LatticeEntity }) {
  const tool = useStore((s) => s.tool);
  const brush = useStore((s) => s.latticeBrush);
  const b = cellBounds(l.cells);
  if (!b) return null;
  const axes = ([0, 1, 2] as const).filter((i) => l.periodic[i]);
  const resize = (axis: 0 | 1 | 2, n: number) => {
    const extent = b.max[axis] - b.min[axis] + 1;
    const next = pruneSiteEdits({ ...l, cells: extendCells(l.cells, axis, 1, n - extent) });
    const others = documentLatticeAtomCount(st().doc) - latticeAtomCount(l);
    if (others + latticeAtomCount(next) > MAX_LATTICE_ATOMS) { st().toast('error', `Not resized: the limit is ${MAX_LATTICE_ATOMS.toLocaleString('en-US')} lattice atoms per project.`); return; }
    st().updateLattice(next, `Set ${l.name} to ${n} cell${n === 1 ? '' : 's'} along ${AXES[axis]}`);
  };
  return (
    <>
      <h3>Size</h3>
      {axes.length > 0 && (
        <div className="grid3">
          {axes.map((i) => (
            <NumberField key={i} label={`Cells along ${AXES[i]}`} value={b.max[i] - b.min[i] + 1} min={1} max={2000} integer step={1}
              onCommit={(n) => resize(i, n)} testId={`lattice-size-${i}`} />
          ))}
        </div>
      )}
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>
        Or drag the face handles in the view (+{AXES[0]}, −{AXES[0]} …): each step adds or removes a whole layer of cells.
      </p>
      {axes.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="row wrap">
            <button className={`btn sm${tool === 'paint' ? ' primary' : ''}`} aria-pressed={tool === 'paint'} onClick={() => st().setTool(tool === 'paint' ? 'select' : 'paint')} data-testid="lattice-paint">
              {tool === 'paint' ? 'Stop painting' : 'Paint cells (P)'}
            </button>
            <Segmented label="Brush" value={brush.mode} onChange={(mode) => st().setLatticeBrush({ mode })}
              options={[{ value: 'add', label: 'Add', title: 'Paint adds cells' }, { value: 'erase', label: 'Erase', title: 'Paint removes cells' }]} />
          </div>
          {l.periodic[2] && (
            <NumberField label={`Brush layer (${AXES[2]} index)`} value={brush.layer} integer step={1} min={-10_000} max={10_000}
              onCommit={(layer) => st().setLatticeBrush({ layer })} testId="lattice-brush-layer" />
          )}
        </div>
      )}
    </>
  );
}

function PlacementControls({ l }: { l: LatticeEntity }) {
  const [axis, setAxis] = useState<'x' | 'y' | 'z'>('z');
  const [deg, setDeg] = useState(90);
  const move = (i: number, v: number) => {
    const origin = [...l.origin] as [number, number, number];
    origin[i] = v;
    st().updateLattice({ ...l, origin }, `Move lattice ${l.name} to origin (${origin.map((x) => x.toFixed(3)).join(', ')}) Å`);
  };
  const rotate = () => {
    if (!Number.isFinite(deg) || deg % 360 === 0) return;
    const next = rotateLattice(l, axisAngle(UNIT[axis], (deg * Math.PI) / 180), latticeCenter(l));
    st().updateLattice(next, `Rotate lattice ${l.name} by ${deg}° about ${axis}`);
  };
  return (
    <>
      <h3>Position</h3>
      <div className="grid3">
        {XYZ.map((k, i) => <NumberField key={k} label={`Origin ${k}`} unit="Å" value={round(l.origin[i]!)} onCommit={(v) => move(i, v)} testId={`lattice-origin-${k}`} />)}
      </div>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <Segmented label="Rotation axis" value={axis} onChange={setAxis} options={XYZ.map((k) => ({ value: k, label: k }))} />
        <div style={{ width: 92 }}><NumberField label="Angle" unit="°" value={deg} min={-360} max={360} onCommit={setDeg} testId="lattice-rotate-angle" /></div>
        <button className="btn sm" onClick={rotate} data-testid="lattice-rotate">Rotate</button>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>Rotates about the centre of the lattice's cells. Drag an atom of the lattice to move it.</p>
    </>
  );
}
const round = (x: number) => Math.round(x * 1e6) / 1e6;

/** The template's parameters: change them and regenerate (same position, orientation and cells where possible). */
function TemplateControls({ l, editable }: { l: LatticeEntity; editable: boolean }) {
  const { catalog, error, retry } = useLatticeCatalog();
  const template = catalog?.get(l.template.id);
  const previous = useMemo(() => (template ? generate(template, l.template.params) : null), [template, l.template.params]);
  const [params, setParams] = useState<Params>(l.template.params);
  const changed = JSON.stringify(params) !== JSON.stringify(l.template.params);
  const next = useMemo(() => (template && changed ? generate(template, params) : null), [template, params, changed]);
  if (error) return <div className="callout error" role="alert"><span>Could not load the lattice library ({error}).</span><button className="btn sm" onClick={retry}>Retry</button></div>;
  if (!catalog) return <p className="muted" role="status">Loading the lattice library…</p>;
  const prev = previous?.ok ? previous.generated : null;
  const sourceBox = <SourceFacts values={prev?.values ?? null} source={l.provenance.source} license={l.provenance.license} testId="lattice-source" />;
  if (!template) {
    return (
      <>
        <h3>Template</h3>
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>
          Made with “{l.template.id}” ({l.template.generator}), which this version's library does not have: the saved cell and atoms are kept as they are.
        </p>
        {sourceBox}
      </>
    );
  }
  const apply = () => {
    if (!next?.ok) return;
    const cur = latticesOf(st().doc).find((x) => x.id === l.id);
    if (!cur) return;
    const out = regenerateLattice(cur, template, params, next.generated, prev, cur.name !== (prev?.name ?? cur.name));
    const others = documentLatticeAtomCount(st().doc) - latticeAtomCount(cur);
    if (others + latticeAtomCount(out) > MAX_LATTICE_ATOMS) { st().toast('error', `Not regenerated: the limit is ${MAX_LATTICE_ATOMS.toLocaleString('en-US')} lattice atoms per project.`); return; }
    st().updateLattice(out, `Regenerate ${cur.name}${cur.name === template.name ? '' : ` (${template.name})`} with new parameters`);
  };
  const change = (key: string, v: ParamValue) => setParams((p) => ({ ...p, [key]: v }));
  return (
    <>
      <h3>{template.name}</h3>
      {l.template.generator !== 'moleq-lattice/1' && <p className="muted" style={{ fontSize: 'var(--text-xs)' }}>Made with generator {l.template.generator}.</p>}
      {template.params.length > 0 && editable && (
        <>
          <ParamForm specs={template.params} values={params} onChange={change} problem={next && !next.ok ? next : null} testPrefix="lattice-edit" />
          {next && !next.ok && next.key === null && <div className="callout error" role="alert">{next.message}</div>}
          <div className="row">
            <button className="btn sm primary" onClick={apply} disabled={!next?.ok} data-testid="lattice-regenerate">Regenerate</button>
            <button className="btn sm" onClick={() => setParams(l.template.params)} disabled={!changed}>Revert</button>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>Regenerating keeps the position, orientation and cells (where the axes still repeat); removed and replaced atoms are kept where their sites still exist.</p>
        </>
      )}
      {prev && <InfoLines info={prev.info} testId="lattice-template-info" />}
      {sourceBox}
    </>
  );
}

/** A copy of the lattice one cell beyond its +a₁ face (or beside it along x), one undo step. */
function duplicate(l: LatticeEntity): void {
  const s = st();
  if (documentLatticeAtomCount(s.doc) + latticeAtomCount(l) > MAX_LATTICE_ATOMS) {
    s.toast('error', `Not duplicated: the limit is ${MAX_LATTICE_ATOMS.toLocaleString('en-US')} lattice atoms per project.`);
    return;
  }
  const b = cellBounds(l.cells);
  const steps = b ? b.max[0] - b.min[0] + 2 : 2;
  const shift: Vec3 = l.periodic[0] ? [l.cell[0][0] * steps, l.cell[0][1] * steps, l.cell[0][2] * steps] : [Math.hypot(...l.cell[0]) + 2, 0, 0];
  const [id] = mintIds(s.doc, 'l', 1);
  s.addLattice({ ...l, id: id!, name: `${l.name} (copy)`.slice(0, 200), origin: [l.origin[0] + shift[0], l.origin[1] + shift[1], l.origin[2] + shift[2]] });
}

/* ---------------------------------------------------------- selected atom */

function SiteSection({ l, site }: { l: LatticeEntity; site: string }) {
  const workspace = useStore((s) => s.workspace);
  const p = parseSiteKey(site);
  const s = p ? l.sites[p.s] : undefined;
  if (!p || !s) return null;
  const z = l.substitutions[site] ?? s.z;
  const pos = latticePoint(l, [p.i + s.f[0], p.j + s.f[1], p.k + s.f[2]]);
  const where = `cell (${p.i}, ${p.j}, ${p.k})`;
  const replace = (nz: number) => {
    const subs = { ...l.substitutions };
    if (nz === s.z) delete subs[site]; else subs[site] = nz;
    st().updateLattice({ ...l, substitutions: subs }, nz === s.z ? `Restore ${elementSymbol(s.z)} at ${where} of ${l.name}` : `Replace ${elementSymbol(z)} with ${elementSymbol(nz)} at ${where} of ${l.name}`);
  };
  return (
    <Section title={`Lattice atom · ${elementSymbol(z)}`} testId="lattice-atom-section">
      <div className="stack">
        <dl className="kv">
          <dt>Site</dt><dd>{p.s}{s.label ? ` · ${s.label}` : ''} (of {l.sites.length})</dd>
          <dt>Cell</dt><dd>({p.i}, {p.j}, {p.k})</dd>
          <dt>Fractional</dt><dd>{s.f.map((x) => x.toFixed(4)).join(', ')}</dd>
          <dt>Position</dt><dd data-testid="lattice-atom-position">{pos.map((x) => x.toFixed(3)).join(', ')} Å</dd>
          {z !== s.z && <><dt>Template element</dt><dd>{elementSymbol(s.z)}</dd></>}
        </dl>
        {workspace === 'build' && (
          <>
            <ElementField label="Element at this site" value={z} onCommit={replace} testId="lattice-atom-element" />
            <div className="row wrap">
              <button className="btn sm danger" onClick={() => st().deleteSelection()} data-testid="lattice-atom-remove">Remove atom (vacancy)</button>
              {z !== s.z && <button className="btn sm" onClick={() => replace(s.z)}>Restore {elementSymbol(s.z)}</button>}
            </div>
          </>
        )}
      </div>
    </Section>
  );
}
