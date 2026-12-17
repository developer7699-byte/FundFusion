import { BadRequestException, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import type { FulfilmentProvider } from './fulfilment.port';

type Db = NodePgDatabase<typeof schema>;

/**
 * Ported from `web/src/features/store/brand-assets.ts`'s deterministic
 * fallback — the formula the browser itself falls back to for a keyword its
 * committed `brand-assets.generated.json` has never seen. That file is the
 * browser's own hand-fetched artwork pipeline and is not imported here: the
 * API does not read a web workspace's build artifact, so a brand the
 * generated file *does* cover can show one colour in the storefront and
 * another in this registry. That divergence is known and is the task's, not
 * this file's, to resolve.
 */
const PALETTE = [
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

/** Must match `hashKeyword` in `web/src/features/store/brand-assets.ts` exactly. */
function hashKeyword(keyword: string): number {
  let hash = 0;
  for (let i = 0; i < keyword.length; i += 1) {
    hash = (hash * 31 + keyword.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Exported for `vault.service.ts`'s loader (Task 5): a brand it creates for
 * a slug the provider has never carried gets the same deterministic colour
 * as one `syncFromCatalogue` would have given it, derived from the slug the
 * same way, rather than a second formula that could drift from this one.
 */
export function brandColour(keyword: string): string {
  return PALETTE[hashKeyword(keyword) % PALETTE.length];
}

const MIN_LOW_STOCK_THRESHOLD = 0;
const MAX_LOW_STOCK_THRESHOLD = 10_000;

export interface BrandRow {
  id: string;
  slug: string;
  name: string;
  category: string;
  colour: string;
  productId: number | null;
  lowStockThreshold: number;
}

function toBrandRow(row: typeof schema.storeBrand.$inferSelect): BrandRow {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    colour: row.colour,
    productId: row.productId,
    lowStockThreshold: row.lowStockThreshold,
  };
}

/**
 * One row per brand (docs/decisions/2026-12-10-own-inventory-enters-the-
 * store.md). A vault card picks a brand from this registry; it never types
 * one, which is what lets the vault and the catalogue agree on identity even
 * though the catalogue carries product ids and names that drift (product 11
 * is "Amazon Fresh Gift Cards" there; the old mock vault held "Amazon Pay").
 *
 * `syncFromCatalogue` is the only writer that runs unattended, and the one
 * rule it never breaks is the delete: a brand the provider stops carrying
 * keeps its row, because vault stock may still be sitting behind its id
 * (`vault_card.brandId` is a foreign key with no `onDelete`) and a brand the
 * provider never carried at all is created later, by the loader (Task 5),
 * with `productId` left null.
 */
export class BrandRegistryService {
  constructor(
    private readonly db: Db,
    private readonly provider: FulfilmentProvider,
  ) {}

  async list(): Promise<BrandRow[]> {
    const rows = await this.db.select().from(schema.storeBrand);
    return rows.map(toBrandRow);
  }

  async bySlug(slug: string): Promise<BrandRow | null> {
    const [row] = await this.db
      .select()
      .from(schema.storeBrand)
      .where(eq(schema.storeBrand.slug, slug))
      .limit(1);
    return row ? toBrandRow(row) : null;
  }

  /**
   * One upsert per catalogue product, keyed on `keyword` → `slug`.
   *
   * `created`/`updated` come from a snapshot read taken before the upsert
   * loop, not from what Postgres reports back — cheaper than an `xmax`
   * trick, and safe here because exactly one process calls this on one
   * scheduled clock (the same single-instance assumption
   * `CatalogueService`'s own cache already leans on), so nothing else is
   * racing it for the same slug between the snapshot and the write.
   *
   * `colour` is set only on insert: it is derived from the slug once, at
   * creation, and a rename must never recolour a brand a customer already
   * recognises by its chip.
   */
  async syncFromCatalogue(
    now: number = Date.now(),
  ): Promise<{ created: number; updated: number }> {
    const catalogue = await this.provider.catalogue();
    const existing = await this.db
      .select({ slug: schema.storeBrand.slug })
      .from(schema.storeBrand);
    const existingSlugs = new Set(existing.map((row) => row.slug));

    let created = 0;
    let updated = 0;

    for (const product of catalogue.products) {
      const slug = product.keyword;

      await this.db
        .insert(schema.storeBrand)
        .values({
          slug,
          name: product.name,
          category: product.category,
          colour: brandColour(slug),
          productId: product.productId,
        })
        .onConflictDoUpdate({
          target: schema.storeBrand.slug,
          set: {
            name: product.name,
            category: product.category,
            productId: product.productId,
            updatedAt: new Date(now),
          },
        });

      if (existingSlugs.has(slug)) {
        updated += 1;
      } else {
        created += 1;
      }
    }

    return { created, updated };
  }

  /**
   * A brand only the vault carries: the provider does not sell it at all, so
   * there is no catalogue product id and `syncFromCatalogue` — which only
   * ever iterates the provider's own catalogue — could never create this
   * row. The loader (Task 5) calls this exactly once, the first time a
   * batch names a slug this registry has never seen.
   */
  async createVaultOnly(
    slug: string,
    name: string,
    category: string,
  ): Promise<BrandRow> {
    const [row] = await this.db
      .insert(schema.storeBrand)
      .values({
        slug,
        name,
        category,
        colour: brandColour(slug),
        productId: null,
      })
      .returning();
    return toBrandRow(row);
  }

  async setLowStockThreshold(
    slug: string,
    threshold: number,
  ): Promise<BrandRow> {
    if (
      !Number.isInteger(threshold) ||
      threshold < MIN_LOW_STOCK_THRESHOLD ||
      threshold > MAX_LOW_STOCK_THRESHOLD
    ) {
      throw new BadRequestException(
        `low-stock threshold must be an integer between ${MIN_LOW_STOCK_THRESHOLD} and ${MAX_LOW_STOCK_THRESHOLD}`,
      );
    }

    const [row] = await this.db
      .update(schema.storeBrand)
      .set({ lowStockThreshold: threshold, updatedAt: new Date() })
      .where(eq(schema.storeBrand.slug, slug))
      .returning();

    if (!row) {
      throw new NotFoundException(`No brand with slug "${slug}".`);
    }
    return toBrandRow(row);
  }
}
