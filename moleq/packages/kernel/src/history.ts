/**
 * Undo/redo over committed scientific edits. Entries store before/after documents
 * (structurally shared, immutable). Undo restores semantic content while the
 * revision counter and ID serial keep advancing monotonically.
 */
import { applyCommand, commandLabel, type Command, type KernelError } from './commands.js';
import type { MoleculeDocument } from './model.js';

export interface HistoryEntry {
  readonly label: string;
  readonly before: MoleculeDocument;
  readonly after: MoleculeDocument;
}
export interface History {
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
}
export interface EditorDocState {
  readonly doc: MoleculeDocument;
  readonly history: History;
}

export const MAX_HISTORY = 500;
export const emptyHistory: History = { past: [], future: [] };

export function commit(state: EditorDocState, cmd: Command): { ok: true; state: EditorDocState } | { ok: false; error: KernelError } {
  const r = applyCommand(state.doc, cmd);
  if (!r.ok) return r;
  const entry: HistoryEntry = { label: commandLabel(cmd), before: state.doc, after: r.doc };
  const past = [...state.history.past, entry].slice(-MAX_HISTORY);
  return { ok: true, state: { doc: r.doc, history: { past, future: [] } } };
}

function restore(current: MoleculeDocument, target: MoleculeDocument): MoleculeDocument {
  return { ...target, revision: current.revision + 1, nextSerial: Math.max(current.nextSerial, target.nextSerial) };
}

export function undo(state: EditorDocState): EditorDocState | null {
  const entry = state.history.past.at(-1);
  if (!entry) return null;
  return {
    doc: restore(state.doc, entry.before),
    history: { past: state.history.past.slice(0, -1), future: [entry, ...state.history.future] },
  };
}

export function redo(state: EditorDocState): EditorDocState | null {
  const entry = state.history.future[0];
  if (!entry) return null;
  return {
    doc: restore(state.doc, entry.after),
    history: { past: [...state.history.past, entry], future: state.history.future.slice(1) },
  };
}
