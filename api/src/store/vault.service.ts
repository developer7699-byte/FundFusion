import { randomUUID } from 'crypto';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { isUniqueViolation } from '../db/pg-errors';
import { AuditService } from '../audit/audit.service';
import { DRIZZLE } from '../ledger/account.service';
import { Decimal, inr, inrString } from '../money/money';
import type { BrandRow } from './brand-registry.service';
import { BrandRegistryService } from './brand-registry.service';
import { CatalogueService } from './catalogue.service';
import { CODE_FINGERPRINT, CodeFingerprint } from './code-fingerprint';
import { SecretBox } from './secret-box';
import { assertNotAboveProvider, defaultSellPriceInr } from './vault-pricing';

type Db = NodePgDatabase<typeof schema>;

export interface LoadBatchInput {
  brandSlug: string;
  /**
   * Only used when `brandSlug` names a brand this registry has never seen.
   * Ignored for an existing brand — renaming through this route would bypass
   * `BrandRegistryService.syncFromCatalogue`'s own "never recolour, never
   * delete" rules.
   */
  brandName?: string;
  brandCategory?: string;
  faceValueInr: string;
  costInr: string;
  /** Omitted means the rule 17 default. */
  priceInr?: string;
  /** ISO date. Null (or omitted) is a card with no expiry. */
  expiresAt?: string | null;
  /** One `code,pin` per line. The pin is optional — plenty of brands issue none. */
  codes: string;
  actorId: string;
}

export interface LoadReport {
  batchId: string;
  loaded: number;
  priceInr: string;
  rejected: { line: number; reason: string }[];
}

interface ParsedLine {
  code: string;
  pin: string | null;
}

type LineResult =
  { ok: true; value: ParsedLine } | { ok: false; reason: string };

/**
 * A length bound only — never a shape. Distributors issue PINs in varied
 * formats, some with hyphens or other separators, and nothing in the brief,
 * the schema (`pin` is plain `text`) or the PRD backs a narrower rule. A
 * comma or a newline can never reach this value regardless: the 2-field
 * split above and the batch's own line split both already consumed those.
 * This bound exists only to catch an unreasonably long field that slipped
 * past the 2-field check as something other than a pin.
 */
const MAX_PIN_LENGTH = 64;

/**
 * Loading the vault's own voucher stock in bulk (docs/decisions/
 * 2026-12-10-own-inventory-enters-the-store.md).
 *
 * One paste, one transaction, one audit row — but a single bad line never
 * sinks the batch. Each line is attempted in its own `SAVEPOINT` (a nested
 * Drizzle `transaction()` call inside the outer one), so a line that trips
 * `vault_card_fingerprint_key`'s unique index rolls back to just before that
 * insert and the loop continues; nothing else the batch already committed is
 * undone. That unique index — not a pre-read — is what actually catches a
 * duplicate: a pre-read of "is this code already here" loses a race the
 * moment a timed-out paste is resubmitted while the first attempt is still
 * mid-flight, which is the exact failure this task exists to close off.
 *
 * Rule 18: no journal is posted here and no money moves. `costInr` lands on
 * each row as metadata, same as `giftCardOrder.providerCostInr`, and never
 * rides along in the report or the audit entry this writes.
 *
 * Rule 17: the sell price defaults to the provider's current price for this
 * brand and face value — read once, via `CatalogueService.browse()`, before
 * any line is touched, never re-read per line — and may never be priced
 * above it. `null` (no `productId`, or a face value the provider does not
 * carry) lifts that ceiling entirely; see `vault-pricing.ts`.
 */
@Injectable()
export class VaultService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly registry: BrandRegistryService,
    private readonly catalogue: CatalogueService,
    private readonly secretBox: SecretBox,
    @Inject(CODE_FINGERPRINT) private readonly fingerprint: CodeFingerprint,
    private readonly audit: AuditService,
  ) {}

  async loadBatch(input: LoadBatchInput): Promise<LoadReport> {
    const actorId = input.actorId?.trim();
    if (!actorId) {
      throw new BadRequestException('A vault load needs an actorId.');
    }

    const brandSlug = input.brandSlug?.trim();
    if (!brandSlug) {
      throw new BadRequestException('A vault load needs a brandSlug.');
    }

    // All money, parsed and refused as a 400 before anything else runs —
    // `inr()` throws a bare RangeError on sub-paisa or malformed input,
    // which is not an HttpException, so left uncaught it would surface as a
    // platform-fault 500 instead of the operator's own typo. `priceInr`,
    // when supplied, does not depend on the brand or the provider's price at
    // all, so it is parsed here too rather than after `resolveBrand` has
    // already had a chance to create a brand row for a batch that is about
    // to be refused anyway.
    const faceValueInr = this.parseMoney(input.faceValueInr, 'face value');
    const costInr = this.parseMoney(input.costInr, 'cost');
    const suppliedPriceInr =
      input.priceInr !== undefined
        ? this.parseMoney(input.priceInr, 'price')
        : null;
    const expiresAt = this.parseExpiry(input.expiresAt);

    const brand = await this.resolveBrand(
      brandSlug,
      input.brandName,
      input.brandCategory,
    );

    // Once per batch, never per line.
    const providerPriceInr = await this.providerPriceFor(
      brand.productId,
      faceValueInr,
    );

    const priceInr =
      suppliedPriceInr ??
      inr(defaultSellPriceInr(providerPriceInr, inrString(faceValueInr)));

    assertNotAboveProvider(inrString(priceInr), providerPriceInr);

    const batchId = randomUUID();
    // A textarea paste commonly ends with a trailing newline, which splits
    // into one extra empty line; dropped here so it is not reported as a
    // spurious "blank code" rejection. A blank line anywhere else in the
    // paste is still exactly that — a line the operator must account for.
    const rawLines = input.codes.split(/\r?\n/);
    const lines =
      rawLines.length > 1 && rawLines[rawLines.length - 1] === ''
        ? rawLines.slice(0, -1)
        : rawLines;
    const rejected: { line: number; reason: string }[] = [];
    let loaded = 0;

    await this.db.transaction(async (tx) => {
      for (let i = 0; i < lines.length; i += 1) {
        const lineNo = i + 1;
        const parsed = parseLine(lines[i]);
        if (!parsed.ok) {
          rejected.push({ line: lineNo, reason: parsed.reason });
          continue;
        }

        const { code, pin } = parsed.value;
        try {
          // A nested `transaction()` call on an in-flight transaction opens
          // a SAVEPOINT rather than a second transaction (drizzle-orm's
          // node-postgres session) — so a unique-violation here rolls back
          // only this one insert, not the whole batch.
          await tx.transaction(async (savepoint) => {
            const sealed = this.secretBox.seal(JSON.stringify({ code, pin }));
            await savepoint.insert(schema.vaultCard).values({
              brandId: brand.id,
              faceValueInr: inrString(faceValueInr),
              priceInr: inrString(priceInr),
              costInr: inrString(costInr),
              secretCiphertext: sealed.ciphertext,
              secretNonce: sealed.nonce,
              secretTag: sealed.tag,
              secretKeyId: sealed.keyId,
              fingerprint: this.fingerprint.of(code),
              expiresAt,
              batchId,
            });
          });
          loaded += 1;
        } catch (err) {
          if (isUniqueViolation(err)) {
            rejected.push({
              line: lineNo,
              reason: 'this code is already in the vault',
            });
            continue;
          }
          throw err;
        }
      }
    });

    // Outside the batch transaction, same as `PurchaseService.buy`'s own
    // audit write — an append-only record of what happened, not itself part
    // of what must roll back together. No code, no pin, ever: rule 15.
    await this.audit.record({
      actorId,
      action: 'VAULT_LOAD_BATCH',
      entity: 'vault_card_batch',
      entityId: batchId,
      reason: 'operator loaded voucher stock into the vault',
      newValue: {
        brandSlug: brand.slug,
        faceValueInr: inrString(faceValueInr),
        priceInr: inrString(priceInr),
        loaded,
        rejected: rejected.length,
      },
    });

    return { batchId, loaded, priceInr: inrString(priceInr), rejected };
  }

  /**
   * An existing brand by slug, or — only when the caller supplied a name —
   * a brand new to this registry entirely, with `productId` left null.
   * Without this escape hatch a brand the provider does not sell could never
   * enter the vault, which is one of the two reasons the vault earns its
   * weight (docs/decisions/2026-12-10-own-inventory-enters-the-store.md).
   */
  private async resolveBrand(
    slug: string,
    name: string | undefined,
    category: string | undefined,
  ): Promise<BrandRow> {
    const existing = await this.registry.bySlug(slug);
    if (existing) return existing;

    const trimmedName = name?.trim();
    if (!trimmedName) {
      throw new BadRequestException(
        `No brand with slug "${slug}" exists yet. Supply brandName (and ` +
          'optionally brandCategory) to create it.',
      );
    }

    try {
      return await this.registry.createVaultOnly(
        slug,
        trimmedName,
        category?.trim() || 'Uncategorised',
      );
    } catch (err) {
      // Two batches naming the same brand-new slug can both pass the
      // `bySlug` read above before either insert commits. `store_brand`'s
      // own unique index on `slug` arbitrates; the loser reads the winner's
      // row back rather than letting a 500 escape from what is, for the
      // caller, a harmless race rather than a fault.
      if (isUniqueViolation(err)) {
        const winner = await this.registry.bySlug(slug);
        if (winner) return winner;
      }
      throw err;
    }
  }

  /**
   * The provider's current customer-facing price for this brand and face
   * value, or `null` when there is none to compare against: no `productId`
   * at all, or a face value this provider does not carry at that id. Reads
   * `CatalogueService.browse()` exactly once — the caller must call this
   * once per batch, never per line.
   */
  private async providerPriceFor(
    productId: number | null,
    faceValueInr: Decimal,
  ): Promise<string | null> {
    if (productId === null) return null;

    const { products } = await this.catalogue.browse();
    const product = products.find((p) => p.productId === productId);
    if (!product) return null;

    const pack = product.packs.find((p) =>
      inr(p.faceValueInr).eq(faceValueInr),
    );
    return pack ? pack.priceInr : null;
  }

  private parseMoney(value: string, label: string): Decimal {
    try {
      return inr(value);
    } catch {
      throw new BadRequestException(
        `"${value}" is not a rupee ${label}. Rupees carry at most 2 decimal places.`,
      );
    }
  }

  private parseExpiry(expiresAt: string | null | undefined): Date | null {
    if (expiresAt === undefined || expiresAt === null) return null;
    const date = new Date(expiresAt);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(
        `"${expiresAt}" is not a valid expiry date.`,
      );
    }
    return date;
  }
}

/**
 * One pasted line, validated on its own. Never echoes the line's own text
 * back in a rejection reason — the line is (or contains) a voucher code,
 * and rule 15 holds for a rejected line exactly as it does for a loaded one.
 */
function parseLine(raw: string): LineResult {
  const fields = raw.split(',');
  if (fields.length > 2) {
    return { ok: false, reason: 'more than 2 comma-separated fields' };
  }

  const code = fields[0]?.trim() ?? '';
  if (!code) {
    return { ok: false, reason: 'blank code' };
  }

  // Validated the same way `code` is above: present-or-absent, and
  // non-blank when present. No format rule — see `MAX_PIN_LENGTH`'s comment.
  const rawPin = fields[1]?.trim() ?? '';
  const pin = rawPin === '' ? null : rawPin;
  if (pin !== null && pin.length > MAX_PIN_LENGTH) {
    return {
      ok: false,
      reason: `malformed pin: longer than ${MAX_PIN_LENGTH} characters`,
    };
  }

  return { ok: true, value: { code, pin } };
}
