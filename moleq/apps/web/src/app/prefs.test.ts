import { describe, expect, it } from 'vitest';
import { migratePrefs } from './store';

describe('saved view settings', () => {
  it('maps the orbital views of earlier versions to the heatmap modes', () => {
    expect(migratePrefs({}).orbitalMode).toBe('bonding');
    expect(migratePrefs({ orbitalView: 'bonds' }).orbitalMode).toBe('bonding');
    for (const v of ['lobes', 'cloud', 'wavefunction', 'density']) expect(migratePrefs({ orbitalView: v }).orbitalMode).toBe('canonical');
    expect(migratePrefs({ orbitalMode: 'bonding', orbitalView: 'cloud' }).orbitalMode).toBe('bonding');
  });
  it('keeps the earlier core setting until types are saved', () => {
    expect(migratePrefs({}).heatTypes).toEqual({ sigma: true, pi: true, 'lone-pair': true, core: false });
    expect(migratePrefs({ showCore: true }).heatTypes.core).toBe(true);
    expect(migratePrefs({ showCore: true, heatTypes: { core: false } }).heatTypes.core).toBe(false);
    expect(migratePrefs({ heatTypes: { pi: false, sigma: 'yes' } }).heatTypes).toEqual({ sigma: true, pi: false, 'lone-pair': true, core: false });
  });
  it('snaps the cutoff to a service level and drops removed toggles', () => {
    expect(migratePrefs({ heatCutoff: -2.97 }).heatCutoff).toBe(-3);
    expect(migratePrefs({ heatCutoff: 'x' }).heatCutoff).toBe(-3);
    expect(migratePrefs({ heatCutoff: Number.NaN }).heatCutoff).toBe(-3);
    expect(migratePrefs({ view: { showOrbitals: false, showGrid: false } }).view).toEqual({ showLabels: false, showGrid: false, showSubgrid: true, showAngles: false });
  });
});
