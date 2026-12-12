import { describe, expect, it } from 'vitest';
import { brandAsset, PALETTE } from './brand-assets';

describe('brandAsset', () => {
  it('returns the same colour for the same keyword every time', () => {
    expect(brandAsset('flipkart').colour).toBe(brandAsset('flipkart').colour);
  });

  it('returns a palette colour for a brand it has never seen', () => {
    expect(PALETTE).toContain(brandAsset('brand-invented-today').colour);
  });

  it('returns a logo path for a brand that has one', () => {
    expect(brandAsset('flipkart').logo).toBe('/brands/flipkart.svg');
  });

  it('returns null rather than a broken path for a brand with no asset', () => {
    expect(brandAsset('brand-invented-today').logo).toBeNull();
  });
});
