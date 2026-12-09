/** The lattice catalogue (generators and the COD materials file), loaded once when the Lattices tab or inspector opens. */
import { useEffect, useState } from 'react';
import {
  LatticeParamError, loadLatticeCatalog, type GeneratedLattice, type LatticeCatalog, type LatticeTemplate, type Params,
} from '@moleq/lattice';

let loaded: LatticeCatalog | null = null;

export function useLatticeCatalog(): { catalog: LatticeCatalog | null; error: string | null; retry(): void } {
  const [catalog, setCatalog] = useState<LatticeCatalog | null>(loaded);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (catalog) return;
    let alive = true;
    loadLatticeCatalog().then(
      (c) => { loaded = c; if (alive) setCatalog(c); },
      (e: unknown) => { if (alive) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { alive = false; };
  }, [catalog, attempt]);
  return { catalog, error, retry: () => { setError(null); setAttempt((n) => n + 1); } };
}

export type Generation =
  | { readonly ok: true; readonly generated: GeneratedLattice }
  | { readonly ok: false; readonly key: string | null; readonly message: string };

/** Run a template; invalid parameters come back as a message for their field (key) or for the whole template. */
export function generate(t: LatticeTemplate, params: Params): Generation {
  try {
    return { ok: true, generated: t.generate(params) };
  } catch (e) {
    if (e instanceof LatticeParamError) return { ok: false, key: e.key, message: e.message };
    return { ok: false, key: null, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Parameters the user edited, per template, kept while the app is open. */
const edited = new Map<string, Params>();
export const editedParams = (t: LatticeTemplate): Params => edited.get(t.id) ?? t.defaults;
export const rememberParams = (t: LatticeTemplate, p: Params): void => { edited.set(t.id, p); };
