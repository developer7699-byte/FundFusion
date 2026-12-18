import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import {
  DISPLAY_ID_TABLES,
  type DisplayIdPrefix,
  parseDisplayId,
} from './display-id';

type Db = NodePgDatabase<typeof schema>;

/**
 * Turns a display id back into the UUID it sits beside.
 *
 * **This is not an authorization boundary.** It takes no caller and filters by
 * nothing: a code for any row resolves. Every handler that uses it runs its own
 * ownership check afterwards, on the resolved UUID, exactly as it would have on
 * a UUID the caller typed. Resolve, then authorize — never the reverse, and
 * never instead.
 *
 * The display id is a way in. The UUID remains the identity: nothing here is a
 * join key, a foreign key or an `Idempotency-Key` (PRD §5).
 */
@Injectable()
export class DisplayIdService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /** The row's UUID, or null for an unknown prefix or no matching row. */
  async resolve(input: string): Promise<string | null> {
    const parsed = parseDisplayId(input);
    if (!parsed) return null;

    const table = DISPLAY_ID_TABLES[parsed.prefix as DisplayIdPrefix];
    if (!table) return null;

    const [row] = await this.db
      .select({ id: table.id })
      .from(table)
      .where(eq(table.displayId, input.toUpperCase()))
      .limit(1);

    return row?.id ?? null;
  }

  /**
   * What controllers call: a display id becomes its UUID, anything else is
   * handed back untouched.
   *
   * Unrecognised input passes through rather than raising, because the handler
   * behind it already answers for an id that matches nothing. A second error
   * here would only be a different way to say the same thing — and a louder one
   * would tell a prober which codes are well-formed.
   */
  async resolveOrSelf(input: string): Promise<string> {
    return (await this.resolve(input)) ?? input;
  }
}
