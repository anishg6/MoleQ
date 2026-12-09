import type { LatticeSite, Vec3 } from '@moleq/kernel';

export type ParamValue = number | string | boolean;
export type Params = Readonly<Record<string, ParamValue>>;

interface ParamBase {
  readonly key: string;
  readonly label: string;
  readonly help?: string;
}
export interface NumberParam extends ParamBase {
  readonly kind: 'number';
  /** Unit shown next to the field: 'Å', '°', '%' or '' (a count). */
  readonly unit: 'Å' | '°' | '%' | '';
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly integer?: boolean;
}
export interface ElementParam extends ParamBase { readonly kind: 'element' }
export interface ChoiceParam extends ParamBase {
  readonly kind: 'choice';
  readonly options: readonly { readonly value: string; readonly label: string }[];
}
export interface BooleanParam extends ParamBase { readonly kind: 'boolean' }
export interface TextParam extends ParamBase {
  readonly kind: 'text';
  readonly maxLength: number;
  readonly rows: number;
}
export type ParamSpec = NumberParam | ElementParam | ChoiceParam | BooleanParam | TextParam;

export type CategoryId =
  | 'twisted' | 'layers' | 'nanostructures' | 'prototypes' | 'materials' | 'surfaces'
  | 'bravais-3d' | 'bravais-2d' | 'models' | 'tilings' | 'custom';

export interface LatticeCategory {
  readonly id: CategoryId;
  readonly name: string;
  readonly summary: string;
}

/** What a template produces: a cell, its basis and a first block of cells. Turned into a LatticeEntity by the app. */
export interface GeneratedLattice {
  readonly name: string;
  readonly cell: readonly [Vec3, Vec3, Vec3];
  readonly periodic: readonly [boolean, boolean, boolean];
  readonly sites: readonly LatticeSite[];
  /** Default stick cutoff (Å): a drawing aid. */
  readonly bondCutoff: number;
  /** Cells along each axis of the first block (1 along non-periodic axes). */
  readonly block: readonly [number, number, number];
  /** Facts about the structure for the inspector (angles, counts, strain), in plain words with units. */
  readonly info: readonly string[];
  /**
   * 'material': the numbers are measured data (source names the publication); 'design': the parameters are free
   * choices of the user (model lattices, prototypes with edited values), not data about a real material.
   */
  readonly values: 'material' | 'design';
  readonly source?: string;
  readonly license?: string;
}

export interface LatticeTemplate {
  readonly id: string;
  readonly name: string;
  readonly category: CategoryId;
  /** One line for the library card. */
  readonly summary: string;
  /** Extra search terms (formula, structure type, Strukturbericht symbol…). */
  readonly keywords: readonly string[];
  readonly params: readonly ParamSpec[];
  readonly defaults: Params;
  /** Periodic dimensions of the result (for the card badge). */
  readonly dimensions: 1 | 2 | 3;
  generate(params: Params): GeneratedLattice;
}

/** Invalid parameter (key names the field; null for the whole template). Shown to the user as is. */
export class LatticeParamError extends Error {
  constructor(readonly key: string | null, message: string) {
    super(message);
    this.name = 'LatticeParamError';
  }
}
