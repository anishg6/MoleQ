import { lazy, memo, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { hillFormula, type BondOrder } from '@moleq/kernel';
import {
  ELEMENTS, ELEMENT_TABLE, LIBRARY, catalogIndexIfLoaded, elementColor, elementColorName, libraryEntryIfLoaded, loadCatalogIndex,
  loadLibraryEntry, prefetchLibraryEntry, searchCatalog, searchLibrary, symbolOf, type CatalogIndex, type CatalogItem,
} from '@moleq/chemistry-data';
import type { Capabilities } from '@moleq/api-client';
import { resolveAttachTarget, useStore, type LibraryTab } from '../../app/store';
import { NumberField } from '../../ui/controls';
import { IconChevron } from '../../ui/icons';

/** Crystal lattices: the catalogue, generators and materials load when the tab is first opened. */
const LatticeTab = lazy(() => import('../lattice/LatticeTab'));
const TABS: readonly LibraryTab[] = ['atoms', 'molecules', 'groups', 'bonds', 'lattices'];
const ORDERS: BondOrder[] = ['single', 'double', 'triple', 'aromatic'];

export const LibraryPanel = memo(function LibraryPanel() {
  const tab = useStore((s) => s.libraryTab);
  const setTab = useStore((s) => s.setLibraryTab);
  const [q, setQ] = useState('');
  return (
    <section aria-label="Library" data-testid="library">
      <div className="tabs" role="tablist" aria-label="Library">
        {TABS.map((t) => (
          <button key={t} role="tab" className="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-testid={`lib-tab-${t}`}>{t[0]!.toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      <div className="section">
        {(tab === 'molecules' || tab === 'groups') && (
          <input className="input" type="search" placeholder={tab === 'molecules' ? 'Search name, synonym, formula, tag…' : 'Search name, formula, tag…'} aria-label="Search library" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 8 }} onKeyDown={(e) => e.stopPropagation()} data-testid="library-search" />
        )}
        {tab === 'atoms' && <AtomsTab />}
        {tab === 'molecules' && <MoleculesTab q={q} />}
        {tab === 'groups' && <GroupsTab q={q} />}
        {tab === 'bonds' && <BondsTab />}
        {tab === 'lattices' && (
          <Suspense fallback={<p className="muted" role="status" data-testid="lattice-loading">Loading lattices…</p>}>
            <LatticeTab />
          </Suspense>
        )}
      </div>
    </section>
  );
});

function AtomsTab() {
  const s = useStore();
  const [xyz, setXyz] = useState<[number, number, number]>([0, 0, 0]);
  return (
    <div className="stack">
      <div className="element-grid">
        {ELEMENTS.map((e) => (
          <button key={e.atomicNumber} className="element-tile" aria-pressed={s.tool === 'place' && s.placeElement === e.atomicNumber}
            onPointerDown={(ev) => { if (ev.button === 0) s.startLibraryDrag({ kind: 'atom', z: e.atomicNumber }); }}
            onClick={() => s.setPlaceElement(e.atomicNumber)} title={`${e.name} (${elementColorName(e.atomicNumber)}): click, then click the view, or drag it into the view. Covalent radius ${e.covalentRadius} Å (RDKit)`} data-testid={`element-${e.symbol}`}>
            <span className="swatch" style={{ background: elementColor(e.atomicNumber) }} aria-hidden="true" />
            <span className="sym">{e.symbol}</span><span className="z">{e.atomicNumber} · {e.name}</span>
          </button>
        ))}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>
        Click an element, then click the grid (z = placement depth) or an atom to add a bonded {ELEMENT_TABLE.get(s.placeElement)?.symbol}, or drag the element into the view.
        One atom is placed and the tool returns to Select; hold Shift to keep placing.
      </p>
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }} data-testid="color-standard">
        Colors (MoleQ standard): H white, C grey, N blue, O red, P orange, S yellow, Cl green; other elements dark red, pink or maroon.
      </p>
      <ComputeElementsNote />
      <NumberField label="Placement plane depth z" unit="Å" value={s.planeZ} onCommit={s.setPlaneZ} />
      <h3>Add at coordinates (keyboard)</h3>
      <div className="grid3">
        {(['x', 'y', 'z'] as const).map((k, i) => (
          <NumberField key={k} label={k} unit="Å" value={xyz[i]!} onCommit={(v) => setXyz((p) => { const n = [...p] as [number, number, number]; n[i] = v; return n; })} testId={`add-${k}`} />
        ))}
      </div>
      <button className="btn" onClick={() => s.placeAtomAt(xyz)} data-testid="add-at-coords">Add {ELEMENT_TABLE.get(s.placeElement)?.symbol} at ({xyz.join(', ')}) Å</button>
    </div>
  );
}

/** Building and computing are separate capabilities: say which elements the running compute service accepts. */
function ComputeElementsNote() {
  const caps = useStore((st) => st.caps);
  if (!caps) return null;
  const all = ELEMENTS.map((e) => e.atomicNumber);
  if (all.every((z) => caps.elements.includes(z))) return null;
  return (
    <div className="callout info" data-testid="compute-elements-note">
      <span>All {all.length} elements can be built and displayed. Calculations in this build accept {caps.elements.map(symbolOf).join(', ')} only (RHF/STO-3G validated for those).</span>
    </div>
  );
}

/**
 * Start a library drag once the pointer has moved a few pixels (a plain click keeps its normal meaning). The
 * molecule's file starts loading on pointer down; the drag begins when it is available and only if the button is
 * still held.
 */
function dragFromRow(ev: React.PointerEvent, entryId: string) {
  if (ev.button !== 0 || useStore.getState().preview) return;
  prefetchLibraryEntry(entryId);
  const x0 = ev.clientX, y0 = ev.clientY;
  let held = true;
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
  };
  const release = () => { held = false; stop(); };
  const move = (m: PointerEvent) => {
    if (Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
    window.removeEventListener('pointermove', move);
    loadLibraryEntry(entryId).then(
      () => { if (held) { stop(); useStore.getState().startLibraryDrag({ kind: 'molecule', entryId }); } },
      (e: unknown) => { stop(); useStore.getState().toast('error', `Could not load the molecule: ${e instanceof Error ? e.message : String(e)}`); },
    );
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
}

type CatalogList = Pick<CatalogIndex, 'entries' | 'categories'>;

/** The bundled molecules as catalog rows: listed at once, before (or without) the catalog index. */
const BUNDLED: CatalogList = {
  categories: [{ id: 'essentials', name: 'Essentials' }],
  entries: LIBRARY.filter((e) => e.kind === 'wholeMolecule').map((e) => ({
    id: e.id, name: e.name, category: 'essentials', formula: hillFormula(e.template, ELEMENT_TABLE), atomCount: e.template.graph.atoms.length,
    elements: [...new Set(e.template.graph.atoms.map((a) => a.atomicNumber))].sort((a, b) => a - b), bundled: true,
  })),
};
const PAGE = 50;

/**
 * The catalog index (names, formulas, categories; no geometry) loads in idle time after start-up, or at once when
 * the user searches. Until then the bundled molecules are listed.
 */
function useCatalogIndex(eager: boolean) {
  const [index, setIndex] = useState<CatalogIndex | null>(catalogIndexIfLoaded);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (index || error) return;
    let alive = true;
    const load = () => loadCatalogIndex().then(
      (x) => { if (alive) setIndex(x); },
      (e: unknown) => { if (alive) setError(e instanceof Error ? e.message : String(e)); },
    );
    if (eager) { void load(); return () => { alive = false; }; }
    const idle = typeof window.requestIdleCallback === 'function';
    const handle = idle ? window.requestIdleCallback(() => void load(), { timeout: 1500 }) : window.setTimeout(() => void load(), 300);
    return () => { alive = false; if (idle) window.cancelIdleCallback(handle); else window.clearTimeout(handle); };
  }, [eager, attempt, index, error]);
  return { index, error, retry: () => { setError(null); setAttempt((n) => n + 1); } };
}

interface Badge { readonly ok: boolean; readonly reason: string }

/** Building and computing are separate capabilities: can this build's RHF service take the molecule as it is? */
function computeBadge(item: CatalogItem, caps: Capabilities | null): Badge | null {
  if (!caps) return null;
  const accepted = caps.elements.map(symbolOf).join(', ');
  const bad = item.elements.filter((z) => !caps.elements.includes(z));
  if (bad.length) return { ok: false, reason: `Build only: RHF/STO-3G in this build accepts ${accepted}; this molecule contains ${bad.map(symbolOf).join(', ')}. It can still be built, edited, saved and exported.` };
  if (item.atomCount > caps.limits.maxAtoms) return { ok: false, reason: `Build only: ${item.atomCount} atoms exceeds this build's calculation limit of ${caps.limits.maxAtoms}.` };
  return { ok: true, reason: `RHF-ready: elements (${accepted}) and size (up to ${caps.limits.maxAtoms} atoms) are within this build's RHF/STO-3G limits; the basis-size limit is checked when you calculate.` };
}

function rowTitle(item: CatalogItem, badge: Badge | null): string {
  const lines = [`${item.name}: ${item.formula}, ${item.atomCount} atoms`];
  if (item.synonyms?.length) lines.push(`Also: ${item.synonyms.join(', ')}`);
  if (item.note) lines.push(item.note);
  if (item.bundled) {
    const p = libraryEntryIfLoaded(item.id)?.provenance;
    if (p) lines.push(`Bundled with the app. ${p.source ?? ''}`, `${p.software ?? ''} ${p.sourceVersion ?? ''}, seed ${p.seed ?? ''}`);
    lines.push('Geometry: force-field conformer, not an experimental structure.');
  } else {
    const match = item.pubchemMatch === 'synonym-match' ? ' (the name is listed as a synonym)' : item.pubchemMatch === 'stereo-parent-match' ? ' (PubChem lists only the stereo-unspecified parent)' : '';
    if (item.pubchemCid) lines.push(`Identity checked against PubChem CID ${item.pubchemCid}${match}.`);
    lines.push(item.geometry === 'experimental'
      ? 'Geometry: experimental bond lengths and angles (NIST CCCBDB); other coordinates from the force field.'
      : 'Geometry: RDKit force-field conformer (MMFF94, or UFF where MMFF94 has no parameters), not an experimental structure.');
  }
  if (badge) lines.push(badge.reason);
  lines.push('Drag into the view to drop it there, or Insert… to preview first.');
  return lines.join('\n');
}

const MoleculeRow = memo(function MoleculeRow({ item, badge, pending, disabled, category }: {
  item: CatalogItem; badge: Badge | null; pending: boolean; disabled: boolean; category?: string;
}) {
  const dwell = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(dwell.current), []);
  const prefetch = () => { if (!item.bundled) prefetchLibraryEntry(item.id); };
  return (
    <div className="lib-item draggable" role="listitem" data-testid={`lib-row-${item.id}`} title={rowTitle(item, badge)}
      onPointerEnter={() => { window.clearTimeout(dwell.current); dwell.current = window.setTimeout(prefetch, 100); }}
      onPointerLeave={() => window.clearTimeout(dwell.current)}
      onFocus={prefetch}
      onPointerDown={(ev) => dragFromRow(ev, item.id)}>
      <div className="lib-item-text">
        <div className="name">{item.name}</div>
        <div className="meta">
          <span className="mono">{item.formula}</span> · {item.atomCount} atoms{category ? ` · ${category}` : ''}
          {item.geometry === 'experimental' && <> · <span data-testid={`exp-geometry-${item.id}`}>experimental geometry</span></>}
        </div>
      </div>
      <div className="lib-item-actions">
        {badge && <span className={`badge${badge.ok ? ' success' : ''}`} data-testid={`rhf-badge-${item.id}`}>{badge.ok ? 'RHF' : 'Build only'}</span>}
        <button className="btn sm" onClick={() => useStore.getState().requestInsert(item.id)} disabled={disabled || pending}
          aria-busy={pending || undefined} aria-label={`Insert ${item.name}`} data-testid={`insert-${item.id}`}>{pending ? 'Loading…' : 'Insert…'}</button>
      </div>
    </div>
  );
});

function MoleculesTab({ q }: { q: string }) {
  // Narrow selectors: dragging or editing elsewhere does not re-render the list.
  const busy = useStore((st) => st.preview !== null);
  const pendingId = useStore((st) => st.insertPending);
  const caps = useStore((st) => st.caps);
  const query = useDeferredValue(q.trim());
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(['essentials']));
  const [rhfOnly, setRhfOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const { index, error, retry } = useCatalogIndex(query !== '');
  const list: CatalogList = index ?? BUNDLED;
  useEffect(() => setLimit(PAGE), [query, rhfOnly]);

  const badges = useMemo(() => new Map(list.entries.map((e) => [e.id, computeBadge(e, caps)])), [list, caps]);
  const shown = useMemo(() => (rhfOnly ? list.entries.filter((e) => badges.get(e.id)?.ok) : list.entries), [list, rhfOnly, badges]);
  const groups = useMemo(() => {
    const m = new Map<string, CatalogItem[]>(list.categories.map((c) => [c.id, []]));
    for (const e of shown) m.get(e.category)?.push(e);
    return m;
  }, [list, shown]);
  const results = useMemo(() => (query ? searchCatalog({ categories: list.categories, entries: shown }, query) : null), [list, shown, query]);
  const categoryName = useMemo(() => new Map(list.categories.map((c) => [c.id, c.name])), [list]);
  const toggle = (id: string) => setOpen((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const row = (e: CatalogItem, withCategory: boolean) => (
    <MoleculeRow key={e.id} item={e} badge={badges.get(e.id) ?? null} pending={pendingId === e.id} disabled={busy}
      {...(withCategory ? { category: categoryName.get(e.category) } : {})} />
  );
  const readyCount = caps ? list.entries.filter((e) => badges.get(e.id)?.ok).length : null;

  return (
    <div className="lib-list" data-testid="molecule-catalog">
      <div className="catalog-toolbar">
        <span data-testid="catalog-count">
          {index ? `${index.entries.length} molecules` : error ? `${BUNDLED.entries.length} bundled molecules` : 'Loading catalog…'}
          {readyCount !== null && index ? ` · ${readyCount} RHF-ready` : ''}
        </span>
        <label className="check" title={caps ? 'List only molecules whose elements and size this build can calculate with RHF/STO-3G' : 'Compute service offline: its element and size limits are unknown'}>
          <input type="checkbox" checked={rhfOnly} disabled={!caps} onChange={(e) => setRhfOnly(e.target.checked)} data-testid="rhf-only" /> RHF-ready only
        </label>
      </div>
      {error && (
        <div className="callout error" role="alert" data-testid="catalog-error">
          <span>Could not load the molecule catalog ({error}). The bundled molecules are still available.</span>
          <button className="btn sm" onClick={retry}>Retry</button>
        </div>
      )}
      {results ? (
        <>
          <div className="muted catalog-results" aria-live="polite" data-testid="catalog-results">
            {results.length === 0 ? `No molecules match “${query}”${rhfOnly ? ' among the RHF-ready ones' : ''}.` : `${results.length} match${results.length === 1 ? '' : 'es'}`}
          </div>
          <div role="list" aria-label="Search results" className="lib-list">{results.slice(0, limit).map((e) => row(e, true))}</div>
          {results.length > limit && (
            <button className="btn sm" onClick={() => setLimit((n) => n + PAGE)} data-testid="catalog-more">
              Show {Math.min(PAGE, results.length - limit)} more ({results.length - limit} not shown)
            </button>
          )}
        </>
      ) : (
        list.categories.map((c) => {
          const items = groups.get(c.id) ?? [];
          const isOpen = open.has(c.id);
          return (
            <section key={c.id} className="catalog-group" aria-label={c.name}>
              <button className="catalog-group-header" aria-expanded={isOpen} aria-controls={`catalog-${c.id}`} onClick={() => toggle(c.id)} data-testid={`lib-cat-${c.id}`}>
                <IconChevron /><span>{c.name}</span><span className="count">{items.length}</span>
              </button>
              {isOpen && (
                <div id={`catalog-${c.id}`} role="list" className="lib-list">
                  {items.length ? items.map((e) => row(e, false)) : <div className="muted catalog-results">None{rhfOnly ? ' RHF-ready' : ''}.</div>}
                </div>
              )}
            </section>
          );
        })
      )}
      <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '6px 0 0' }}>Drag a molecule into the view to drop it at that point (one undo step), or use Insert… to preview and rotate it first. Either way it is a separate component with fresh atom IDs, not bonded to existing atoms.</p>
    </div>
  );
}

function GroupsTab({ q }: { q: string }) {
  const s = useStore();
  const items = searchLibrary(q, 'attachableFragment');
  const target = resolveAttachTarget(s.doc, s.selection);
  return (
    <div className="lib-list">
      <div className={`callout ${target.ok ? 'success' : 'info'}`} data-testid="attach-target">
        {target.ok ? <span>Target: anchor <span className="mono">{target.anchor}</span>, leaving <span className="mono">{target.leaving.join(', ')}</span></span>
          : <span>Select the terminal H to replace (or anchor, then leaving atom) in the viewport.</span>}
      </div>
      {items.map((e) => (
        <div className="lib-item" key={e.id} title={`${e.provenance.source}\nAnchor ${e.attachmentSites[0]?.anchorAtomId}, leaving ${e.attachmentSites[0]?.leavingAtomIds.join(', ')}`}>
          <div>
            <div className="name">{e.name}</div>
            <div className="meta">{e.tags.find((t) => t.startsWith('-')) ?? ''} · {e.attachmentSites[0]?.allowedBondOrders.join('/')} bond</div>
          </div>
          <button className="btn sm" disabled={!target.ok || !!s.preview} onClick={() => s.beginAttach(e.id)} data-testid={`attach-${e.id}`}>Attach…</button>
        </div>
      ))}
    </div>
  );
}

function BondsTab() {
  const s = useStore();
  const pair = s.selection.length === 2 ? (s.selection as [string, string]) : null;
  const existing = pair ? s.doc.graph.bonds.find((b) => (b.atomA === pair[0] && b.atomB === pair[1]) || (b.atomA === pair[1] && b.atomB === pair[0])) : undefined;
  return (
    <div className="stack">
      <div className="field">Bond order for the Bond tool and bonded placement
        <div className="segmented" role="group" aria-label="Bond order">
          {ORDERS.map((o) => <button key={o} aria-pressed={s.bondOrder === o} onClick={() => s.setBondOrder(o)}>{o}</button>)}
        </div>
      </div>
      {pair ? (
        <div className="stack">
          <span>Selected pair <span className="mono">{pair[0]}–{pair[1]}</span>: {existing ? `${existing.order} bond (${existing.provenance.origin})` : 'not bonded'}</span>
          <div className="row wrap">
            {ORDERS.map((o) => <button key={o} className="btn sm" disabled={existing?.order === o} onClick={() => s.setBondBetween(pair[0], pair[1], o)} data-testid={`set-bond-${o}`}>{existing ? 'Make' : 'Add'} {o}</button>)}
            {existing && <button className="btn sm danger" onClick={() => s.setBondBetween(pair[0], pair[1], null)}>Remove bond</button>}
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>Bond edits change connectivity only; atoms are never moved. The electronic calculation depends on nuclei, not drawn bonds.</p>
        </div>
      ) : <p className="muted" style={{ margin: 0 }}>Select exactly two atoms to add, change or remove a bond, or use the Bond tool (B).</p>}
    </div>
  );
}
