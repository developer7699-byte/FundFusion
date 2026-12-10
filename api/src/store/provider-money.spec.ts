import { inrFromProvider } from './provider-money';

describe('inrFromProvider', () => {
  it('converts a JSON number through its string form', () => {
    expect(inrFromProvider(858.06)).toBe('858.06');
  });

  it('accepts a whole number', () => {
    expect(inrFromProvider(899)).toBe('899.00');
  });

  it('refuses a value that does not round-trip to NUMERIC(20,2)', () => {
    expect(() => inrFromProvider(858.0600000000001)).toThrow(/round-trip/i);
  });

  it('refuses a value too large for the column', () => {
    expect(() => inrFromProvider(1e20)).toThrow(/range/i);
  });

  it('refuses null, undefined and a non-numeric string', () => {
    for (const bad of [null, undefined, 'abc', {}]) {
      expect(() => inrFromProvider(bad)).toThrow();
    }
  });
});
