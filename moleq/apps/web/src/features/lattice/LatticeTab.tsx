/**
 * Library → Lattices: the lattice catalogue (twisted and moiré bilayers, 2D materials, nanotubes, crystal prototypes,
 * measured COD structures, surfaces, Bravais lattices, tilings, model and custom lattices) and a designer for the
 * chosen template. "Place in view" turns on the Lattice tool: click the grid for the first block, or drag to lay out
 * cells like a wall. Loaded lazily with the tab.
 */
import { memo, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { MAX_LATTICE_ATOMS, documentLatticeAtomCount, mintIds, type Vec3 } from '@moleq/kernel';
import { createLatticeEntity, type CategoryId, type LatticeCatalog, type LatticeTemplate, type ParamValue, type Params } from '@moleq/lattice';
import { useStore } from '../../app/store';
import { IconChevron } from '../../ui/icons';
import { CellFacts, InfoLines, SourceFacts } from './LatticeFacts';
import { ParamForm } from './ParamForm';
import { editedParams, generate, rememberParams, useLatticeCatalog } from './useLatticeCatalog';

const DIMS = { 1: '1D', 2: '2D', 3: '3D' } as const;
let openTemplate: string | null = null;
let openCategories: ReadonlySet<CategoryId> = new Set<CategoryId>(['twisted', 'layers']);

export default function LatticeTab() {
  const { catalog, error, retry } = useLatticeCatalog();
  const [templateId, setTemplateId] = useState<string | null>(openTemplate);
  const choose = (id: string | null) => { openTemplate = id; setTemplateId(id); };
  if (error) {
    return (
      <div className="callout error" role="alert" data-testid="lattice-catalog-error">
        <span>Could not load the lattice library ({error}).</span>
        <button className="btn sm" onClick={retry}>Retry</button>
      </div>
    );
  }
  if (!catalog) return <p className="muted" role="status" data-testid="lattice-loading">Loading lattices…</p>;
  const template = templateId ? catalog.get(templateId) : undefined;
  return template
    ? <Designer key={template.id} template={template} onBack={() => choose(null)} />
    : <Catalogue catalog={catalog} onChoose={choose} />;
}

/* --------------------------------------------------------------- catalogue */

function Catalogue({ catalog, onChoose }: { catalog: LatticeCatalog; onChoose(id: string): void }) {
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const [open, setOpen] = useState(openCategories);
  const results = useMemo(() => (query ? catalog.search(query) : null), [catalog, query]);
  const categoryName = useMemo(() => new Map(catalog.categories.map((c) => [c.id, c.name])), [catalog]);
  const toggle = (id: CategoryId) => setOpen((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    openCategories = n;
    return n;
  });
  const measured = catalog.templates.filter((t) => t.category === 'materials').length;
  return (
    <div className="lib-list" data-testid="lattice-catalog">
      <input className="input" type="search" placeholder="Search: graphene, twisted, perovskite, fcc, MoS₂…" aria-label="Search lattices"
        value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} data-testid="lattice-search" />
      <div className="catalog-toolbar">
        <span data-testid="lattice-count">{catalog.templates.length} lattices · {measured} measured structures (COD)</span>
      </div>
      {results ? (
        <>
          <div className="muted catalog-results" aria-live="polite" data-testid="lattice-results">
            {results.length === 0 ? `No lattices match “${query}”.` : `${results.length} match${results.length === 1 ? '' : 'es'}`}
          </div>
          <div role="list" aria-label="Search results" className="lib-list">
            {results.map((t) => <TemplateRow key={t.id} t={t} category={categoryName.get(t.category)} onChoose={onChoose} />)}
          </div>
        </>
      ) : (
        catalog.categories.map((c) => {
          const items = catalog.inCategory(c.id);
          const isOpen = open.has(c.id);
          return (
            <section key={c.id} className="catalog-group" aria-label={c.name}>
              <button className="catalog-group-header" aria-expanded={isOpen} aria-controls={`lattice-cat-${c.id}`} title={c.summary}
                onClick={() => toggle(c.id)} data-testid={`lattice-cat-${c.id}`}>
                <IconChevron /><span>{c.name}</span><span className="count">{items.length}</span>
              </button>
              {isOpen && (
                <div id={`lattice-cat-${c.id}`} role="list" className="lib-list">
                  <div className="muted catalog-results">{c.summary}</div>
                  {items.map((t) => <TemplateRow key={t.id} t={t} onChoose={onChoose} />)}
                </div>
              )}
            </section>
          );
        })
      )}
      <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '6px 0 0' }}>
        Choose a lattice to set its parameters, then place it: click the grid for one block, or drag to lay out cells along its
        axes. Drag a selected lattice's face handles to add or remove layers of cells. Lattices are for design only: calculations treat isolated molecules.
      </p>
    </div>
  );
}

const TemplateRow = memo(function TemplateRow({ t, category, onChoose }: { t: LatticeTemplate; category?: string | undefined; onChoose(id: string): void }) {
  return (
    <div className="lib-item lattice-row" role="listitem" data-testid={`lattice-row-${t.id}`} title={`${t.name}: ${t.summary}`}>
      <button className="lib-item-text lattice-row-button" onClick={() => onChoose(t.id)} aria-label={`Design ${t.name}`}>
        <div className="name">{t.name}</div>
        <div className="meta"><span>{t.summary}</span>{category && <span>· {category}</span>}</div>
      </button>
      <div className="lib-item-actions">
        <span className="badge">{DIMS[t.dimensions]}</span>
        {t.category === 'materials' && <span className="badge success" title="Measured crystal structure (Crystallography Open Database)">COD</span>}
      </div>
    </div>
  );
});

/* ---------------------------------------------------------------- designer */

function Designer({ template, onBack }: { template: LatticeTemplate; onBack(): void }) {
  const [params, setParams] = useState<Params>(() => editedParams(template));
  const deferred = useDeferredValue(params);
  const result = useMemo(() => generate(template, deferred), [template, deferred]);
  const placing = useStore((s) => s.tool === 'lattice' && s.latticeDraft?.templateId === template.id);
  const docAtoms = useStore((s) => documentLatticeAtomCount(s.doc));
  const change = (key: string, v: ParamValue) => setParams((p) => {
    const next = { ...p, [key]: v };
    rememberParams(template, next);
    return next;
  });
  const reset = () => { rememberParams(template, template.defaults); setParams(template.defaults); };

  // The open designer is what the Lattice tool (K) places; while placing, the ghost follows the parameters.
  useEffect(() => {
    const s = useStore.getState();
    if (result.ok) s.setLatticeDraft({ templateId: template.id, templateName: template.name, params: deferred, generated: result.generated });
    else if (s.latticeDraft?.templateId === template.id) s.setLatticeDraft(null);
  }, [result, deferred, template]);

  const g = result.ok ? result.generated : null;
  const blockAtoms = g ? g.block[0] * g.block[1] * g.block[2] * g.sites.length : 0;
  const over = docAtoms + blockAtoms > MAX_LATTICE_ATOMS;
  const draft = () => (g ? { templateId: template.id, templateName: template.name, params: deferred, generated: g } : null);
  const place = () => {
    const s = useStore.getState();
    if (placing) { s.setTool('select'); return; }
    const d = draft();
    if (!d) return;
    if (s.latticeDraft?.templateId !== d.templateId || s.latticeDraft.generated !== d.generated) s.setLatticeDraft(d);
    s.beginLatticePlacement();
  };
  const addAtOrigin = () => {
    const s = useStore.getState();
    if (!g || over) return;
    const [id] = mintIds(s.doc, 'l', 1);
    const origin: Vec3 = [0, 0, 0];
    if (s.addLattice(createLatticeEntity({ id: id!, template, params: deferred, generated: g, origin }))) s.fitView();
  };

  return (
    <div className="stack" data-testid="lattice-designer">
      <div className="row">
        <button className="btn sm" onClick={onBack} data-testid="lattice-back" aria-label="Back to all lattices"><span style={{ display: 'inline-flex', transform: 'rotate(90deg)', width: 14 }}><IconChevron /></span> All lattices</button>
        <span className="badge" style={{ marginLeft: 'auto' }}>{DIMS[template.dimensions]}</span>
      </div>
      <div>
        <h3 style={{ marginTop: 0 }} data-testid="lattice-designer-name">{template.name}</h3>
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>{template.summary}</p>
      </div>
      {template.params.length > 0 && (
        <>
          <ParamForm specs={template.params} values={params} onChange={change} problem={result.ok ? null : result} testPrefix="lattice-param" />
          <div className="row"><button className="btn sm" onClick={reset} disabled={params === template.defaults} data-testid="lattice-reset">Reset to defaults</button></div>
        </>
      )}
      {!result.ok && result.key === null && <div className="callout error" role="alert" data-testid="lattice-error">{result.message}</div>}
      {g && (
        <>
          <CellFacts cell={g.cell} periodic={g.periodic} sites={g.sites} />
          <dl className="kv">
            <dt>First block</dt>
            <dd data-testid="lattice-block">{g.block.filter((_, i) => g.periodic[i]).join(' × ') || '1'} cells · {blockAtoms.toLocaleString('en-US')} atoms</dd>
          </dl>
          <InfoLines info={g.info} testId="lattice-designer-info" />
          <SourceFacts values={g.values} source={g.source} license={g.license} testId="lattice-designer-source" />
        </>
      )}
      {over && <div className="callout warning" data-testid="lattice-budget">This block would take the project past {MAX_LATTICE_ATOMS.toLocaleString('en-US')} lattice atoms ({docAtoms.toLocaleString('en-US')} placed). Delete a lattice or lay out fewer cells.</div>}
      <div className="row wrap">
        <button className={`btn${placing ? '' : ' primary'}`} onClick={place} disabled={!g} aria-pressed={placing} data-testid="lattice-place">
          {placing ? 'Stop placing' : 'Place in view'}
        </button>
        <button className="btn" onClick={addAtOrigin} disabled={!g || over} data-testid="lattice-add-origin">Add at origin</button>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>
        {placing
          ? 'Click the grid to place one block, or press and drag to lay out cells along the in-plane axes (like a wall). Shift keeps the tool; Esc stops.'
          : 'Place in view (K) turns on the Lattice tool. Changing a parameter while placing updates the preview.'}
      </p>
    </div>
  );
}
