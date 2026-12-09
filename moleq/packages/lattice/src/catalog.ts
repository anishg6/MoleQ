/**
 * The lattice library: every template, grouped in categories and searchable. Building it needs the materials file,
 * which is loaded once (lazily) by loadLatticeCatalog().
 */
import { bravaisTemplates } from './bravais.js';
import { customTemplates } from './custom.js';
import { layerTemplates } from './layers.js';
import { checkMaterials, materialTemplates, type MaterialsFile } from './materials.js';
import { prototypeTemplates } from './prototypes.js';
import { slabTemplates } from './slab.js';
import { tilingTemplates } from './tilings.js';
import { tubeTemplates } from './tubes.js';
import { twistedTemplates } from './twisted.js';
import type { CategoryId, LatticeCategory, LatticeTemplate } from './types.js';

export const LATTICE_CATEGORIES: readonly LatticeCategory[] = [
  { id: 'twisted', name: 'Twisted & moiré', summary: 'Commensurate twisted bilayers, multilayers and heterobilayers' },
  { id: 'layers', name: '2D materials', summary: 'Monolayers and stacks of layered crystals' },
  { id: 'nanostructures', name: 'Nanotubes & ribbons', summary: 'Rolled and cut honeycomb layers' },
  { id: 'prototypes', name: 'Crystal prototypes', summary: 'Structure types with editable elements and lattice constants' },
  { id: 'materials', name: 'Materials (COD)', summary: 'Measured crystal structures from the Crystallography Open Database' },
  { id: 'surfaces', name: 'Surfaces', summary: 'Slabs cut along Miller planes' },
  { id: 'bravais-3d', name: 'Bravais lattices (3D)', summary: 'The 14 space lattices' },
  { id: 'bravais-2d', name: 'Bravais lattices (2D)', summary: 'The 5 plane lattices' },
  { id: 'tilings', name: 'Archimedean tilings', summary: 'The 11 uniform tilings of the plane' },
  { id: 'models', name: 'Model lattices', summary: 'Lieb, pyrochlore and stacked lattices' },
  { id: 'custom', name: 'Custom', summary: 'Your own cell and atoms' },
];

export interface LatticeCatalog {
  readonly categories: readonly LatticeCategory[];
  readonly templates: readonly LatticeTemplate[];
  readonly materials: MaterialsFile;
  get(id: string): LatticeTemplate | undefined;
  inCategory(id: CategoryId): readonly LatticeTemplate[];
  /** Templates whose name, summary, keywords or category contain every word of the query (case and subscripts ignored). */
  search(query: string): readonly LatticeTemplate[];
}

const SUBSCRIPTS: Readonly<Record<string, string>> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '′': "'", '−': '-' };
export function normalizeSearch(s: string): string {
  return s.toLowerCase().replace(/[₀-₉′−]/g, (c) => SUBSCRIPTS[c] ?? c);
}

export function buildLatticeCatalog(materials: MaterialsFile): LatticeCatalog {
  const templates: LatticeTemplate[] = [
    ...twistedTemplates(materials), ...layerTemplates(materials), ...tubeTemplates(materials), ...prototypeTemplates(materials),
    ...materialTemplates(materials), ...slabTemplates(materials), ...bravaisTemplates(), ...tilingTemplates(), ...customTemplates(),
  ];
  const byId = new Map(templates.map((t) => [t.id, t]));
  if (byId.size !== templates.length) throw new Error('lattice catalog: duplicate template IDs');
  const categoryName = new Map(LATTICE_CATEGORIES.map((c) => [c.id, c.name]));
  const haystack = new Map(templates.map((t) => [t.id, normalizeSearch([t.name, t.summary, ...t.keywords, categoryName.get(t.category) ?? ''].join(' '))]));
  return {
    categories: LATTICE_CATEGORIES,
    templates,
    materials,
    get: (id) => byId.get(id),
    inCategory: (id) => templates.filter((t) => t.category === id),
    search(query) {
      const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
      if (!words.length) return templates;
      return templates.filter((t) => words.every((w) => haystack.get(t.id)!.includes(w)));
    },
  };
}

let catalogPromise: Promise<LatticeCatalog> | null = null;
/** The catalog, built once; a failed load can be retried. */
export function loadLatticeCatalog(): Promise<LatticeCatalog> {
  catalogPromise ??= import('./files.js')
    .then((f) => f.importMaterialsFile())
    .then((mod) => buildLatticeCatalog(checkMaterials(mod.default)))
    .catch((e: unknown) => {
      catalogPromise = null;
      throw e;
    });
  return catalogPromise;
}
