import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../db/schema';
import type { SealedSecret } from './secret-box';

type Db = NodePgDatabase<typeof schema>;

/**
 * The seam between our own stock and the storefront that renders it.
 *
 * `StorefrontService` merges the vault into the catalogue, and it depends on
 * this interface rather than on `VaultService` for one concrete reason: the
 * dependency would otherwise be a cycle. `VaultService` already consumes
 * `CatalogueService.browse()` to read the provider's price when pricing a new
 * batch (rule 17), so a catalogue that knew about the vault would be a
 * catalogue the vault reads to price itself.
 *
 * That cycle is not only a wiring problem. `browse()` on `CatalogueService`
 * is deliberately still the *provider's* view, because rule 17 prices our
 * stock against what the provider charges — never against a merged figure
 * our own stock has already influenced.
 */
export const VAULT_STOCK_READER = Symbol('VAULT_STOCK_READER');

/**
 * One card, claimed and not yet sold. The sealed secret is copied onto the
 * order as-is rather than re-sealed: re-sealing would mean opening the code
 * in the purchase path, and the only code path allowed to open one is the
 * privileged reveal (rule 15).
 */
export interface ClaimedCard {
  id: string;
  brandId: string;
  faceValueInr: string;
  priceInr: string;
  costInr: string;
  secret: SealedSecret;
}

/**
 * The one method the purchase router needs from the vault.
 *
 * Narrower than `VaultService` on purpose: the router has no business with
 * loading, voiding or revealing, and a test of the provider path should not
 * have to build an encryption key and a brand registry to prove that our own
 * stock was empty.
 */
export interface VaultClaimer {
  claim(
    tx: Db,
    brandId: string,
    faceValueInr: string,
    now: number,
  ): Promise<ClaimedCard | null>;
}

/**
 * One brand-and-denomination's worth of our own sellable stock.
 *
 * `brandName` and `category` travel with it because a brand the provider has
 * never carried has no catalogue product to borrow them from, and the
 * storefront cannot render a tile without them.
 *
 * `priceInr` is the cheapest eligible card for the denomination, never the
 * average, and `available` counts only what `claim` could serve right now —
 * same `AVAILABLE` status and same expiry floor — so a tile never advertises
 * stock the claim would refuse.
 */
export interface VaultOption {
  /**
   * The registry row's id, which is what `VaultService.claim` addresses a
   * brand by. It travels with the stock so the purchase router can claim
   * without a second lookup — and because an option with no vault stock has
   * no brand id here, the router knows from the absence alone that there is
   * nothing of ours to claim.
   */
  brandId: string;
  brandSlug: string;
  brandName: string;
  category: string;
  faceValueInr: string;
  priceInr: string;
  available: number;
}

export interface VaultStockReader {
  stockFor(now: number): Promise<VaultOption[]>;
}

/**
 * How every option the storefront renders is addressed, whether the vault
 * serves it, the provider serves it, or both do.
 *
 * Brand slug and face value, because that is the pair decision rule 2 routes
 * on and a brand is 1:1 with a catalogue product in the registry
 * (`syncFromCatalogue` sets `slug = product.keyword`). A provider pack id
 * could not address a denomination only the vault holds, and a vault card id
 * could not address one only the provider holds.
 */
export function optionIdFor(brandSlug: string, faceValueInr: string): string {
  return `${brandSlug}:${faceValueInr}`;
}

/** `null` for anything that is not `<brandSlug>:<faceValueInr>`. */
export function parseOptionId(
  optionId: string,
): { brandSlug: string; faceValueInr: string } | null {
  const at = optionId.lastIndexOf(':');
  if (at <= 0 || at === optionId.length - 1) return null;
  return {
    brandSlug: optionId.slice(0, at),
    faceValueInr: optionId.slice(at + 1),
  };
}
