import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { RoleName } from '../../capability/capability.types';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/**
 * Whether `userId` currently holds `role` — read from the database on every
 * call, never from the access token, for the same reason `AdminGuard` and
 * `StaffGuard` read it fresh each request: a token minted before a
 * revocation must not keep that role's power until it expires.
 *
 * `AdminGuard` and `StaffGuard` each run this exact join inline, once per
 * route, to decide whether the *request* proceeds at all; they are left as
 * they are. This is the helper for everywhere else one caller's role gates
 * something inline, where a guard is not the shape of the check:
 * `ResolutionService`'s own SUPER_ADMIN gate, and `StoreController`'s
 * `withMoney` — which must never be a client parameter and so is derived
 * from exactly this, and nothing else.
 */
export async function hasRole(
  db: Db,
  userId: string,
  role: RoleName,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.userRole.id })
    .from(schema.userRole)
    .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
    .where(and(eq(schema.userRole.userId, userId), eq(schema.role.name, role)))
    .limit(1);

  return row !== undefined;
}
