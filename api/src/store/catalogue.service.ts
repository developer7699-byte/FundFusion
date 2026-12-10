import type { FulfilmentProvider, Catalogue, PackForOrder, Product } from './fulfilment.port';

export type ProviderReachability = 'OK' | 'GRACE' | 'UNREACHABLE';

/** Browser-safe: `products` is already filtered and carries no cost field. */
export interface BrowseResult {
  products: Product[];
  reachability: ProviderReachability;
  isStale: boolean;
  servedAt: Date;
}

const CACHE_TTL_MS = 60_000;
const GRACE_MS = 30 * 60_000;

/**
 * The seam that absorbed the 2026-12-10 outage: the provider's deployment
 * vanished mid-afternoon, every path including `/openapi.json` started
 * answering Railway's own 404, and it is still down. Browsing survives that
 * for 30 minutes on the last catalogue this service managed to fetch; buying
 * does not, because a PackForOrder served from a stale catalogue could carry
 * a cost figure the provider has since changed.
 *
 * Cache lives in an instance field, the same shape as `RateService.lastGood`
 * — the plan's "Redis is already in use" was wrong (nothing in `api/src`
 * reads `REDIS_URL`), and a single API instance (`p2p.gateway.ts:51`) needs
 * nothing more than process memory.
 */
export class CatalogueService {
  private cached: Catalogue | null = null;
  /** When the last fetch attempt (success or failure) happened — gates the 60s TTL. */
  private lastAttemptAt: number | null = null;
  /** When the provider last answered successfully — the grace window runs from here. */
  private lastSuccessAt: number | null = null;
  /** Flips true the instant a fetch fails; cleared the instant one succeeds. */
  private failed = false;

  constructor(private readonly provider: FulfilmentProvider) {}

  async browse(now: number = Date.now()): Promise<BrowseResult> {
    await this.ensureFresh(now);

    const reachability = this.reachability(now);
    const products =
      reachability === 'UNREACHABLE'
        ? []
        : (this.cached?.products ?? []).filter((p) => !p.requiresUid);

    // Two different facts, both folded into one flag the browser can act on:
    // our own reachability (could we reach the provider just now?) and the
    // provider's own `sync_status.is_stale` on the catalogue it last handed
    // us (is *its* sync fresh?). A provider that is perfectly reachable but
    // whose own sync has fallen behind must still show stale — reachability
    // alone would silently hide that.
    const isStale = reachability !== 'OK' || Boolean(this.cached?.isStale);

    return { products, reachability, isStale, servedAt: new Date(now) };
  }

  async packForOrder(packId: number, now: number = Date.now()): Promise<PackForOrder | null> {
    // Same freshness check as browse(): a provider that has gone quiet since
    // the last browse must still be caught here, not just where browsing
    // happens to have last looked.
    await this.ensureFresh(now);
    if (this.reachability(now) === 'UNREACHABLE') return null;
    return this.provider.packForOrder(packId);
  }

  /**
   * The first failed fetch flips this away from OK immediately — the grace
   * period below governs what `browse()` serves, never what is reported.
   */
  reachability(now: number = Date.now()): ProviderReachability {
    if (!this.failed) return 'OK';
    if (this.lastSuccessAt !== null && now - this.lastSuccessAt <= GRACE_MS) return 'GRACE';
    return 'UNREACHABLE';
  }

  private async ensureFresh(now: number): Promise<void> {
    if (this.lastAttemptAt !== null && now - this.lastAttemptAt < CACHE_TTL_MS) {
      return; // still within the 60s TTL, whether the last attempt succeeded or not
    }

    try {
      this.cached = await this.provider.catalogue();
      this.lastAttemptAt = now;
      this.lastSuccessAt = now;
      this.failed = false;
    } catch {
      // Keep the last good catalogue in `this.cached` untouched. Record the
      // attempt so the outage doesn't retry on every single call, but leave
      // `lastSuccessAt` alone — it's the clock the grace period reads.
      this.lastAttemptAt = now;
      this.failed = true;
    }
  }
}
