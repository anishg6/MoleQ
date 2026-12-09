import { describe, expect, it } from 'vitest';
import {
  ATOM_DISPLAY_FRACTION, ELEMENTS, ELEMENT_COLOR_PROVENANCE, ELEMENT_COLORS, NAMED_COLOR_ELEMENTS, SUPPORTED_ATOMIC_NUMBERS,
  UNKNOWN_ELEMENT_COLOR, atomDisplayRadius, elementColor, elementColorName,
} from '../src/index.js';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** Hue in degrees [0, 360), saturation and lightness in [0, 1]. */
function hsl(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l };
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)), l };
}

describe('atom color standard (maintainer instruction, 2026-12-07)', () => {
  it('gives the seven named elements their named colors', () => {
    const named = { 1: 'white', 8: 'red', 17: 'green', 7: 'blue', 6: 'grey', 16: 'yellow', 15: 'orange' };
    for (const [z, name] of Object.entries(named)) expect(elementColorName(Number(z)), `Z=${z}`).toBe(name);
    expect([...NAMED_COLOR_ELEMENTS].sort((a, b) => a - b)).toEqual([1, 6, 7, 8, 15, 16, 17]);
  });

  it('uses the Jmol CPK hex values for the named elements (they match the names)', () => {
    const jmol = { 1: '#FFFFFF', 6: '#909090', 7: '#3050F8', 8: '#FF0D0D', 15: '#FF8000', 16: '#FFFF30', 17: '#1FF01F' };
    for (const [z, hex] of Object.entries(jmol)) expect(elementColor(Number(z)), `Z=${z}`).toBe(hex);
  });

  it('renders each named color with the hue its name says', () => {
    const c = (z: number) => hsl(elementColor(z));
    expect(c(1).l).toBe(1); // white
    expect(c(6).s).toBe(0); // grey: no hue
    expect(c(6).l).toBeGreaterThan(0.35);
    expect(c(6).l).toBeLessThan(0.75);
    expect(c(8).h <= 5 || c(8).h >= 355).toBe(true); // red
    expect(c(7).h).toBeGreaterThan(220); // blue
    expect(c(7).h).toBeLessThan(240);
    expect(c(17).h).toBeGreaterThan(100); // green
    expect(c(17).h).toBeLessThan(140);
    expect(c(16).h).toBeGreaterThan(55); // yellow
    expect(c(16).h).toBeLessThan(65);
    expect(c(15).h).toBeGreaterThan(25); // orange
    expect(c(15).h).toBeLessThan(40);
  });

  it('puts every other element, and the unknown-element fallback, in the dark red / pink / maroon family', () => {
    const others = SUPPORTED_ATOMIC_NUMBERS.filter((z) => !NAMED_COLOR_ELEMENTS.has(z));
    expect(others.sort((a, b) => a - b)).toEqual([9, 35, 53]);
    for (const z of [...others, 0, 2, 26, 118]) {
      const { h, s } = hsl(elementColor(z));
      expect(h >= 315 || h <= 10, `Z=${z} hue ${h.toFixed(1)}° (${elementColor(z)})`).toBe(true);
      expect(s, `Z=${z} saturation`).toBeGreaterThan(0.4);
    }
    expect([9, 35, 53].map(elementColorName)).toEqual(['pink', 'dark red', 'maroon']);
  });

  it('covers every element the editor supports, and falls back to deep pink otherwise', () => {
    for (const z of SUPPORTED_ATOMIC_NUMBERS) expect(ELEMENT_COLORS.has(z), `Z=${z}`).toBe(true);
    expect(UNKNOWN_ELEMENT_COLOR).toBe('#FF1493');
    expect(elementColor(118)).toBe(UNKNOWN_ELEMENT_COLOR);
    expect(elementColor(0)).toBe(UNKNOWN_ELEMENT_COLOR);
    expect(elementColorName(118)).toBe('deep pink');
  });

  it('is well formed and traceable to a pinned source', () => {
    for (const [z, hex] of ELEMENT_COLORS) {
      expect(Number.isInteger(z) && z >= 1).toBe(true);
      expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(ELEMENT_COLOR_PROVENANCE.standard).toContain('maintainer');
    expect(ELEMENT_COLOR_PROVENANCE.software).toBe('Jmol');
    expect(ELEMENT_COLOR_PROVENANCE.sourceVersion).toMatch(/^[0-9a-f]{40}$/);
    expect(ELEMENT_COLOR_PROVENANCE.file).toContain('PAL.java');
  });
});

describe('atom display radius', () => {
  it('is a fixed fraction of the RDKit van der Waals radius', () => {
    for (const e of ELEMENTS) expect(atomDisplayRadius(e.atomicNumber)).toBeCloseTo(ATOM_DISPLAY_FRACTION * e.vdwRadius, 12);
    expect(atomDisplayRadius(1)).toBeCloseTo(0.192, 12);
    expect(atomDisplayRadius(6)).toBeCloseTo(0.272, 12);
  });

  it('is smaller than the earlier spheres (H 0.24 Å, C 0.36 Å) and stays well inside a bond', () => {
    expect(atomDisplayRadius(1)).toBeLessThan(0.24 * 0.85);
    expect(atomDisplayRadius(6)).toBeLessThan(0.36 * 0.8);
    // Two bonded spheres leave a visible gap: radii sum < 70% of the proposed bond length.
    for (const a of ELEMENTS) for (const b of ELEMENTS)
      expect(atomDisplayRadius(a.atomicNumber) + atomDisplayRadius(b.atomicNumber), `${a.symbol}-${b.symbol}`).toBeLessThan(0.7 * (a.covalentRadius + b.covalentRadius));
  });
});
