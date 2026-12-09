/**
 * Loader for the materials file (data/lattice/materials.json, about 120 kB). catalog.ts imports this module only
 * dynamically, so the file becomes a chunk of its own that loads when the lattice library first opens. Never import
 * this module statically.
 */
export function importMaterialsFile(): Promise<{ default: unknown }> {
  return import('../../../data/lattice/materials.json');
}
