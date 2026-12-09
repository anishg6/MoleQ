/**
 * File loaders for the molecule catalog (data/library/catalog/). catalog.ts imports this module only dynamically:
 * the bundler turns the per-molecule import below into a map with one entry per molecule file (about 47 kB for
 * 426 molecules), and that map must not be part of the start-up bundle. Never import this module statically.
 */
export function importCatalogIndex(): Promise<{ default: unknown }> {
  return import('../../../data/library/catalog/index.json');
}

/** `id` must already be checked against the catalog id pattern (lowercase letters, digits and hyphens). */
export function importCatalogMolecule(id: string): Promise<{ default: unknown }> {
  return import(`../../../data/library/catalog/molecules/${id}.json`);
}
