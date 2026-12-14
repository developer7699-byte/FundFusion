import { BadRequestException } from '@nestjs/common';
import { assertNotAboveProvider, defaultSellPriceInr } from './vault-pricing';

describe('defaultSellPriceInr (rule 17)', () => {
  it("defaults to the provider's customer price for the same brand and face value", () => {
    expect(defaultSellPriceInr('858.06', '899.00')).toBe('858.06');
  });

  it('defaults to face value where the provider does not carry the brand', () => {
    expect(defaultSellPriceInr(null, '499.00')).toBe('499.00');
  });
});

describe('assertNotAboveProvider (rule 17)', () => {
  it("allows a price below the provider's", () => {
    expect(() => assertNotAboveProvider('800.00', '858.06')).not.toThrow();
  });

  it("allows a price equal to the provider's", () => {
    expect(() => assertNotAboveProvider('858.06', '858.06')).not.toThrow();
  });

  it("refuses a price above the provider's, naming both figures", () => {
    expect(() => assertNotAboveProvider('900.00', '858.06')).toThrow(
      BadRequestException,
    );
    expect(() => assertNotAboveProvider('900.00', '858.06')).toThrow(
      /900\.00/,
    );
    expect(() => assertNotAboveProvider('900.00', '858.06')).toThrow(
      /858\.06/,
    );
  });

  it('refuses a zero or negative price', () => {
    expect(() => assertNotAboveProvider('0.00', '858.06')).toThrow(
      BadRequestException,
    );
    expect(() => assertNotAboveProvider('-10.00', '858.06')).toThrow(
      BadRequestException,
    );
  });

  it('allows a price below face value where the provider does not carry the brand', () => {
    expect(() => assertNotAboveProvider('499.00', null)).not.toThrow();
  });
});
