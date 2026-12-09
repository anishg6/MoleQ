/** Display formatting only. Stored/exported values always keep full float64 precision. */
export function fmt(x: number | null | undefined, digits = 6): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return x.toFixed(digits);
}
export function fmtSci(x: number | null | undefined, digits = 2): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return x === 0 ? '0' : x.toExponential(digits);
}
export function fmtEnergy(ha: number, unit: 'Ha' | 'eV', hartreeToEv: number | null, digits?: number): string {
  if (unit === 'eV' && hartreeToEv) return `${(ha * hartreeToEv).toFixed(digits ?? 4)}`;
  return ha.toFixed(digits ?? 8);
}
export function fmtCoef(re: number, im: number): string {
  const r = re.toFixed(10);
  return Math.abs(im) > 0 ? `${r} ${im < 0 ? '−' : '+'} ${Math.abs(im).toExponential(2)}i` : r;
}
export const deg = (rad: number) => (rad * 180) / Math.PI;

const SUPERSCRIPT_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
/** Atom formal charge as a label superscript: 1 → ⁺, −1 → ⁻, 2 → ²⁺; no charge → ''. */
export function chargeSuperscript(q: number | undefined): string {
  if (!q) return '';
  const n = Math.abs(q);
  return `${n === 1 ? '' : [...String(n)].map((d) => SUPERSCRIPT_DIGITS[Number(d)]).join('')}${q > 0 ? '⁺' : '⁻'}`;
}
