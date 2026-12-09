/**
 * Orbital type marks shared by the Orbitals panel and the orbital table, in the heatmap's colors (one hue per type:
 * σ amber, π violet, lone pair teal, core slate; antibonding and empty types hatched in the hue they derive from).
 */
import type { CSSProperties } from 'react';
import type { CanonicalComposition, OrbitalTypeId } from '@moleq/compute-spec';
import { TYPE_INFO, compositionParts, rampCss, type RampName } from './heatmapData';

const typeStyle = (type: OrbitalTypeId) => ({ '--type': TYPE_INFO[type].color }) as CSSProperties;

/** Symbol of an orbital type (σ, π, n, core, σ*, π*, empty) on its color. */
export function TypeChip({ type, symbol }: { type: OrbitalTypeId; symbol?: string | undefined }) {
  const info = TYPE_INFO[type];
  return <span className={`type-chip${info.hatched ? ' hatched' : ''}`} style={typeStyle(type)} title={info.name}>{symbol ?? info.symbol}</span>;
}

/** Share of each localized type in a canonical orbital, as a stacked bar. */
export function CompositionBar({ comp }: { comp: CanonicalComposition | undefined }) {
  const parts = compositionParts(comp);
  if (!parts.length) return null;
  const title = parts.map((p) => `${TYPE_INFO[p.type].name} ${Math.round(p.weight * 100)}%`).join(' · ');
  return (
    <span className="comp-bar" role="img" aria-label={title} title={title}>
      {parts.map((p) => (
        <span key={p.type} className={TYPE_INFO[p.type].hatched ? 'hatched' : undefined} style={{ ...typeStyle(p.type), flexGrow: p.fraction }} />
      ))}
    </span>
  );
}

/** Type of a canonical orbital: composition bar and label ("σ + n", "π*"). */
export function CanonicalType({ comp }: { comp: CanonicalComposition | undefined }) {
  if (!comp) return null;
  return <span className="mo-type"><CompositionBar comp={comp} /> <span className="mo-type-label">{comp.label}</span></span>;
}

/** A heat ramp as a small color bar (dark = low |ψ|², light = high). */
export function RampBar({ name }: { name: RampName }) {
  return <span className="ramp-bar" style={{ background: rampCss(name) }} aria-hidden="true" />;
}
