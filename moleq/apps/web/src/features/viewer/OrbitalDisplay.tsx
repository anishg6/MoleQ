/**
 * Orbitals in the 3D view, computed by the compute service from the current SCF result (the Build step draws none):
 * - bonding mode: a see-through heatmap of |ψ|² of the localized orbitals (intrinsic bond orbitals), one heat ramp
 *   per type: σ amber, π violet, lone pair teal, core slate. An orbital highlighted in the list is drawn at full
 *   strength while the others are dimmed.
 * - canonical mode: |ψ|² of the shown canonical orbital, red where ψ ≥ 0 and blue where ψ < 0.
 * Meanwhile atoms are drawn as element labels at the nuclei (Viewport), so the heatmap is not hidden behind spheres
 * and sticks. Nothing is drawn for a stale result or while atoms move (see orbitalScene).
 */
import { lazy, Suspense, useMemo } from 'react';
import { orbitalScene, useStore } from '../../app/store';
import { PHASE_RAMP, type RampName } from '../orbitals/heatmapData';

const VolumeHeatmap = lazy(() => import('./VolumeHeatmap'));
const BOTH: readonly boolean[] = [true, true];

export function OrbitalDisplay() {
  const scene = useStore(orbitalScene);
  if (!scene) return null;
  return <Suspense fallback={null}>{scene === 'heatmap' ? <BondingHeatmap /> : <CanonicalDensity />}</Suspense>;
}

function BondingHeatmap() {
  const heat = useStore((s) => s.heatmap?.data ?? null);
  const types = useStore((s) => s.heatTypes);
  const cutoff = useStore((s) => s.heatCutoff);
  const highlightId = useStore((s) => s.highlightLmo);
  const ramps = useMemo<readonly RampName[]>(() => heat?.volumeChannels ?? [], [heat]);
  const visible = useMemo(() => (heat?.volumeChannels ?? []).map((t) => types[t]), [heat, types]);
  const highlight = useMemo(() => {
    const o = highlightId ? heat?.orbitals.find((x) => x.id === highlightId) : undefined;
    return o ? { volume: o.volume, ramp: o.type as RampName } : null;
  }, [heat, highlightId]);
  if (!heat) return null;
  return <VolumeHeatmap grid={heat.grid} encoding={heat.encoding} volume={heat.volume} ramps={ramps} visible={visible} cutoff={cutoff} highlight={highlight} />;
}

function CanonicalDensity() {
  const d = useStore((s) => s.density?.data ?? null);
  const cutoff = useStore((s) => s.heatCutoff);
  const ramps = useMemo<readonly RampName[]>(() => (d?.volumeChannels ?? []).map((c) => PHASE_RAMP[c]), [d]);
  if (!d) return null;
  return <VolumeHeatmap grid={d.grid} encoding={d.encoding} volume={d.volume} ramps={ramps} visible={BOTH} cutoff={cutoff} highlight={null} />;
}
