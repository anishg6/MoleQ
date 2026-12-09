/**
 * Loads orbital heatmaps and canonical-orbital densities off the main thread: request, JSON parse, contract
 * validation (compute-spec v1) and base64 decoding happen here; the decoded bytes are transferred, not copied.
 */
import { ApiRequestError, createClient } from '@moleq/api-client';
import { decodeDensity, decodeHeatmap, transferables, type DensityData, type HeatmapData } from './heatmapData';

export type HeatmapRequest =
  | { readonly id: number; readonly kind: 'heatmap'; readonly scfResultId: string; readonly spacing: number }
  | { readonly id: number; readonly kind: 'density'; readonly scfResultId: string; readonly orbitalId: string; readonly spacing: number };
export type HeatmapResponse =
  | { readonly id: number; readonly ok: true; readonly data: HeatmapData | DensityData }
  | { readonly id: number; readonly ok: false; readonly message: string };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<HeatmapRequest>) => void) | null;
  postMessage(message: HeatmapResponse, transfer?: Transferable[]): void;
};
const api = createClient({ timeoutMs: 600_000 });

ctx.onmessage = (e) => {
  const req = e.data;
  const load = req.kind === 'heatmap'
    ? api.orbitalHeatmap(req.scfResultId, req.spacing).then(decodeHeatmap)
    : api.orbitalDensity(req.scfResultId, req.orbitalId, req.spacing).then(decodeDensity);
  load.then(
    (data) => ctx.postMessage({ id: req.id, ok: true, data }, transferables(data)),
    (err: unknown) => ctx.postMessage({
      id: req.id, ok: false,
      message: err instanceof ApiRequestError ? `${err.error.message}${err.error.suggestion ? ` ${err.error.suggestion}` : ''}` : (err as Error).message,
    }),
  );
};
