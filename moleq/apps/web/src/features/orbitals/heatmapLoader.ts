/**
 * Main-thread side of the heatmap worker. The worker (and its contract validator) is created on first use, so it
 * costs nothing at start-up. Requests resolve with decoded data or reject with the service's message.
 */
import type { DensityData, HeatmapData } from './heatmapData';
import type { HeatmapRequest, HeatmapResponse } from './heatmap.worker';

type Pending = { resolve: (d: HeatmapData | DensityData) => void; reject: (e: Error) => void };
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./heatmap.worker.ts', import.meta.url), { type: 'module', name: 'moleq-heatmap' });
  worker.onmessage = (e: MessageEvent<HeatmapResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.data); else p.reject(new Error(e.data.message));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(`Heatmap loader failed: ${e.message}`));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

type Body<K extends HeatmapRequest['kind']> = Omit<Extract<HeatmapRequest, { kind: K }>, 'id' | 'kind'>;
function request(kind: HeatmapRequest['kind'], body: Body<'heatmap'> | Body<'density'>): Promise<HeatmapData | DensityData> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, kind, ...body });
  });
}

export const loadHeatmap = (scfResultId: string, spacing: number) => request('heatmap', { scfResultId, spacing }) as Promise<HeatmapData>;
export const loadDensity = (scfResultId: string, orbitalId: string, spacing: number) =>
  request('density', { scfResultId, orbitalId, spacing }) as Promise<DensityData>;
