import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { float64Hex, sha256Hex } from '../src/index.js';

describe('sha256', () => {
  it('matches node:crypto (independent oracle)', () => {
    fc.assert(fc.property(fc.string({ unit: 'grapheme', maxLength: 300 }), (s) => {
      expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
    }));
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('float64Hex is exact big-endian IEEE-754 and normalizes -0', () => {
    expect(float64Hex(1)).toBe('3ff0000000000000');
    expect(float64Hex(-0)).toBe('0000000000000000');
    expect(float64Hex(0.74)).toBe('3fe7ae147ae147ae');
  });
});
