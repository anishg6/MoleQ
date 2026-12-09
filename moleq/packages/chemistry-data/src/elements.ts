import type { ElementFacts, ElementTable } from '@moleq/kernel';
import elementsJson from '../../../data/library/elements.json';
import colorsJson from '../../../data/library/element-colors.json';

export interface ElementRecord extends ElementFacts {
  readonly name: string;
  readonly atomicWeight: number;
  /** Å, van der Waals radius (RDKit periodic table); used only to size atoms in the view. */
  readonly vdwRadius: number;
}

export const ELEMENT_DATA_PROVENANCE = elementsJson.provenance;
export const ELEMENTS: readonly ElementRecord[] = elementsJson.elements as ElementRecord[];
export const ELEMENT_TABLE: ElementTable = new Map(ELEMENTS.map((e) => [e.atomicNumber, e]));
export const SUPPORTED_ATOMIC_NUMBERS: readonly number[] = ELEMENTS.map((e) => e.atomicNumber);
const RECORDS: ReadonlyMap<number, ElementRecord> = new Map(ELEMENTS.map((e) => [e.atomicNumber, e]));

/**
 * Atom display colors: the MoleQ atom color standard set by the maintainer (2026-12-07):
 * H white, O red, Cl green, N blue, C grey, S yellow, P orange; every other element in the
 * dark red / pink / maroon family. Hex values and sources in data/library/element-colors.json.
 * A rendering convention only, used identically in the 3D view and in every panel.
 */
export const ELEMENT_COLOR_PROVENANCE = colorsJson.provenance;
export const ELEMENT_COLORS: ReadonlyMap<number, string> = new Map(Object.entries(colorsJson.colors).map(([z, hex]) => [Number(z), hex]));
const COLOR_NAMES: ReadonlyMap<number, string> = new Map(Object.entries(colorsJson.names).map(([z, n]) => [Number(z), n]));
/** Elements the standard names explicitly; all others belong to the dark red / pink / maroon family. */
export const NAMED_COLOR_ELEMENTS: ReadonlySet<number> = new Set(colorsJson.named);
/** Color for an element without an entry: Jmol's deep pink, so a missing entry is never disguised. */
export const UNKNOWN_ELEMENT_COLOR: string = colorsJson.unknown;
export function elementColor(z: number): string {
  return ELEMENT_COLORS.get(z) ?? UNKNOWN_ELEMENT_COLOR;
}
/** Plain-language color name (for tooltips and legends), e.g. "red" for oxygen. */
export function elementColorName(z: number): string {
  return COLOR_NAMES.get(z) ?? colorsJson.unknownName;
}

/**
 * Atom sphere radius = this fraction of the van der Waals radius. Reduced from about 0.20
 * (H 0.24 Å, C 0.36 Å) at the maintainer's request (2026-12-07) so small molecules stay compact.
 */
export const ATOM_DISPLAY_FRACTION = 0.16;
/** Display radius in Å of an atom sphere: a drawing convention, not a physical size. */
export function atomDisplayRadius(z: number): number {
  return ATOM_DISPLAY_FRACTION * (RECORDS.get(z)?.vdwRadius ?? 1.8);
}

export function elementBySymbol(symbol: string): ElementRecord | undefined {
  const s = symbol.trim().toLowerCase();
  return ELEMENTS.find((e) => e.symbol.toLowerCase() === s);
}
export function symbolOf(z: number): string {
  return ELEMENT_TABLE.get(z)?.symbol ?? `Z${z}`;
}

/**
 * Initial bond length proposal (Å) = sum of RDKit single-bond covalent radii.
 * A placement proposal only; the user sees and can edit it before committing.
 */
export function proposedBondLength(zA: number, zB: number): number {
  return (ELEMENT_TABLE.get(zA)?.covalentRadius ?? 0.75) + (ELEMENT_TABLE.get(zB)?.covalentRadius ?? 0.75);
}
