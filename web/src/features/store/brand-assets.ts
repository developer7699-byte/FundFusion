// The provider's catalogue carries no artwork of any kind — no image, logo
// or colour field, on any product (rooter-observed-api.md). Brand art for
// the store screens comes from a one-time, by-hand fetch instead:
// scripts/fetch-brand-assets.mjs writes real logos under public/brands/ and
// records them, alongside a colour, into brand-assets.generated.json. Both
// are committed; nothing here ever touches the network.
//
// A keyword the generated file has never seen — the provider adding a
// brand next month, or a typo — still needs *something* to render, so its
// colour is derived on the spot from the same palette, hashed from the
// keyword so one brand always lands on the same colour rather than a new
// one each render.
import generated from './brand-assets.generated.json';

/** Fixed accent palette a brand's colour is always drawn from, one way or the other. */
export const PALETTE = [
  '#F59E0B',
  '#3B82F6',
  '#10B981',
  '#F43F5E',
  '#EC4899',
  '#8B5CF6',
  '#06B6D4',
  '#F97316',
  '#64748B',
  '#14B8A6',
] as const;

interface BrandAssetEntry {
  logo: string | null;
  colour: string;
}

const GENERATED: Record<string, BrandAssetEntry> = generated;

// Must match the identical function in scripts/fetch-brand-assets.mjs: the
// script pins a brand's colour with this formula at fetch time, and this is
// the same formula a brand missing from the generated file falls back to
// at read time, so a keyword's colour never depends on which of the two
// paths produced it.
function hashKeyword(keyword: string): number {
  let hash = 0;
  for (let i = 0; i < keyword.length; i += 1) {
    hash = (hash * 31 + keyword.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

const KEYWORD_SUFFIXES = [
  '-money-gift-voucher',
  '-gift-voucher',
  '-gift-vouchers',
  '-gift-cards',
  '-gift-card',
  '-subscription',
  '-game-pass',
  '-pokecoins',
  '-uc-purchase',
  '-diamonds',
] as const;

/**
 * A brand's artwork: a logo path under `/brands/` if the fetch script got
 * one, `null` otherwise — and a colour that is always present, so a brand
 * the fetch script never heard of is never blank.
 */
export function brandAsset(keyword: string): { logo: string | null; colour: string } {
  const normalized = keyword.trim().toLowerCase();
  const known = GENERATED[normalized];
  if (known) return known;

  for (const suffix of KEYWORD_SUFFIXES) {
    if (normalized.endsWith(suffix)) {
      const base = normalized.slice(0, -suffix.length);
      if (GENERATED[base]) return GENERATED[base];
    }
  }

  return {
    logo: null,
    colour: PALETTE[hashKeyword(keyword) % PALETTE.length],
  };
}
