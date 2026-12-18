import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { desc, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { CapabilityService } from '../capability/capability.service';
import { SessionService } from '../auth/v1/session.service';
import { AuditService } from '../audit/audit.service';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import { GoogleOauthService } from '../auth/v1/google-oauth.service';
import { NotificationService } from '../notifications/notification.service';
import type { CapabilityKey } from '../capability/capability.types';
import { resolveNetwork } from '../chain/chain.config';

type Db = NodePgDatabase<typeof schema>;

const UNIQUE_VIOLATION = '23505';
function isUniqueViolation(err: unknown): boolean {
  let cur: unknown = err;
  for (let d = 0; cur && d < 5; d++) {
    if ((cur as { code?: string }).code === UNIQUE_VIOLATION) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

@Injectable()
export class V1Service {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly accounts: AccountService,
    private readonly balances: BalanceService,
    private readonly capabilities: CapabilityService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly otp: EmailOtpService,
    private readonly google: GoogleOauthService,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * Seed the reference data a fresh database needs: the four roles, the
   * capabilities each role grants, and the USDT asset. Idempotent.
   */
  async seed(): Promise<{ seeded: true }> {
    for (const name of [
      'CUSTOMER',
      'MERCHANT',
      'SUPPORT',
      'SUPER_ADMIN',
    ] as const) {
      await this.db.insert(schema.role).values({ name }).onConflictDoNothing();
    }

    const grants: [string, CapabilityKey][] = [
      ['CUSTOMER', 'DEPOSIT'],
      ['CUSTOMER', 'WITHDRAW'],
      ['CUSTOMER', 'SEND'],
      ['CUSTOMER', 'P2P_BUY'],
      ['CUSTOMER', 'P2P_SELL'],
      ['MERCHANT', 'DEPOSIT'],
      ['MERCHANT', 'WITHDRAW'],
      ['MERCHANT', 'P2P_BUY'],
      ['MERCHANT', 'P2P_SELL'],
      // docs/decisions/2026-12-05-phase-2-store-and-recharge.md: GIFT_CARD
      // is granted to CUSTOMER only. The phase-2 migration also grants this
      // row directly, but e2e suites TRUNCATE role_capability and rebuild it
      // through this seed, so it has to be listed here too or it vanishes
      // the moment a test resets.
      ['CUSTOMER', 'GIFT_CARD'],
      // Recharge, round `recharge-a1topup-r2` Q9: CUSTOMER only. A merchant
      // desk exists to provide liquidity, not to recharge phones, and nobody
      // has asked for it. Per-user DENY in CapabilityService already covers a
      // risk hold, so this needs no second mechanism either way.
      ['CUSTOMER', 'UTILITY'],
      // GIFT_CARD_SOURCE (tier 3) is granted to NO role, deliberately. A
      // desk earns it one row at a time from an admin, because sourcing
      // hands a customer's locked funds to that desk against a code nobody
      // can verify — round `giftcard-tier3-merchants-r2` Q3. The absence
      // here is the decision, not an omission.
      // SUPPORT reads everything and moves no money (PRD §9.2) — no grants.
    ];
    for (const [role, capability] of grants) {
      await this.db
        .insert(schema.roleCapability)
        .values({ role: role as 'CUSTOMER', capability })
        .onConflictDoNothing();
    }

    const [asset] = await this.db
      .insert(schema.asset)
      .values({
        symbol: 'USDT',
        name: 'Tether USD',
        decimals: 18,
        kind: 'CRYPTO',
      })
      .onConflictDoNothing()
      .returning({ id: schema.asset.id });

    // The network the wallet derives addresses against (PRD §8.1). Without
    // it a seeded environment looks complete and then fails at the first
    // deposit address, which is the worst moment to discover it.
    const assetId =
      asset?.id ??
      (
        await this.db
          .select({ id: schema.asset.id })
          .from(schema.asset)
          .where(eq(schema.asset.symbol, 'USDT'))
          .limit(1)
      )[0]?.id;

    if (assetId) {
      const network = resolveNetwork();
      await this.db
        .insert(schema.blockchainNetwork)
        .values({
          assetId,
          code: network.networkCode,
          name: network.networkName,
        })
        .onConflictDoNothing();
    }

    return { seeded: true };
  }

  /**
   * Registration starts an account; it does not open one. PRD §9.1: the
   * account stays PENDING_VERIFICATION and holds no session until a code
   * sent to that address comes back.
   */
  async register(email: string, password: string, displayName: string) {
    let userId: string;
    try {
      const [row] = await this.db
        .insert(schema.user)
        .values({
          email: email.toLowerCase(),
          passwordHash: await bcrypt.hash(password, 10),
          displayName,
          status: 'PENDING_VERIFICATION',
        })
        .returning({ id: schema.user.id });
      userId = row.id;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('That email already has an account.');
      }
      throw err;
    }

    await this.grantCustomerRole(userId);

    await this.otp.request(userId, email, 'REGISTER');
    return { userId, otpRequired: true as const };
  }

  /** The code proves the address exists and belongs to whoever registered. */
  async verifyEmail(email: string, code: string) {
    const user = await this.byEmail(email);
    await this.otp.consume(user.id, email, 'REGISTER', code);

    await this.db
      .update(schema.user)
      .set({
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        updatedAt: new Date(),
      })
      .where(eq(schema.user.id, user.id));

    const tokens = await this.sessions.issue(user.id, { userAgent: 'v1-api' });
    return { userId: user.id, ...tokens };
  }

  /**
   * Step one of two (PRD §9.1): the password is checked here, and a code goes
   * to the address. No session exists yet.
   *
   * The answer is the same whether the address is unknown or the password is
   * wrong — otherwise this endpoint tells a stranger which of your customers
   * have accounts.
   */
  async login(email: string, password: string) {
    const user = await this.db
      .select({
        id: schema.user.id,
        email: schema.user.email,
        passwordHash: schema.user.passwordHash,
        status: schema.user.status,
      })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1)
      .then((rows) => rows[0]);

    /**
     * A Google-created account has no password at all (`passwordHash` is
     * null), so there is nothing here that any password can match. Saying so
     * plainly beats "that email and password do not match", which would send
     * someone who never chose a password round the password-reset loop
     * forever.
     *
     * It does confirm that the address has an account — but `register`
     * already answers 409 for a taken address, so the oracle exists either
     * way and this adds nothing to it.
     */
    if (user && user.passwordHash === null) {
      throw new UnauthorizedException(
        'That account signs in with Google. Use the Google button.',
      );
    }

    const ok = user?.passwordHash
      ? await bcrypt.compare(password, user.passwordHash)
      : false;
    if (!ok) {
      throw new UnauthorizedException('That email and password do not match.');
    }
    if (user.status === 'SUSPENDED' || user.status === 'CLOSED') {
      throw new UnauthorizedException('That account is not active.');
    }

    await this.otp.request(user.id, user.email, 'LOGIN');
    return { otpRequired: true as const };
  }

  /**
   * Step one of a password reset (questions round pwreset1, Q1): a code goes
   * to the address. Nothing changes yet.
   *
   * An address with no account gets the same answer as one with an account —
   * this route must not become the account oracle `login` is careful not to
   * be. A Google account is the one case answered plainly (Q3): it has no
   * password hash, so no code and no new password could ever sign it in, and
   * `login` already says exactly this rather than sending someone round a
   * reset loop that cannot finish.
   */
  async requestPasswordReset(email: string) {
    const [user] = await this.db
      .select({
        id: schema.user.id,
        email: schema.user.email,
        passwordHash: schema.user.passwordHash,
        status: schema.user.status,
      })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1);

    if (user?.passwordHash === null) {
      throw new UnauthorizedException(
        'That account signs in with Google. Use the Google button.',
      );
    }

    const resettable =
      user && user.status !== 'SUSPENDED' && user.status !== 'CLOSED';
    if (resettable) {
      await this.otp.request(user.id, user.email, 'RESET_PASSWORD');
    }

    return { sent: true as const };
  }

  /**
   * Step two: the code and the new password together.
   *
   * Every session is revoked (Q4). A reset is what someone does after losing
   * control of a password, so any refresh token issued before it may belong
   * to whoever took it — changing the lock while leaving the intruder inside
   * is not a reset. No session is issued here either: the new password signs
   * in fresh, through the ordinary two-step login.
   */
  async resetPassword(email: string, code: string, password: string) {
    const user = await this.byEmail(email);
    await this.otp.consume(user.id, email, 'RESET_PASSWORD', code);

    await this.db
      .update(schema.user)
      .set({
        passwordHash: await bcrypt.hash(password, 10),
        updatedAt: new Date(),
      })
      .where(eq(schema.user.id, user.id));

    await this.sessions.revokeAll(user.id);

    return { reset: true as const };
  }

  /**
   * A new code for a sign-in or registration already under way. The screen
   * that asks for it holds no password, so `EmailOtpService.resend` binds
   * this to the challenge the password already opened.
   */
  async resendOtp(
    email: string,
    purpose: 'REGISTER' | 'LOGIN' | 'RESET_PASSWORD',
  ) {
    return this.otp.resend(email, purpose);
  }

  /** Step two: the code becomes a session. */
  async loginVerify(email: string, code: string) {
    const user = await this.byEmail(email);
    await this.otp.consume(user.id, email, 'LOGIN', code);

    await this.db
      .update(schema.user)
      .set({ lastLoginAt: new Date() })
      .where(eq(schema.user.id, user.id));

    const tokens = await this.sessions.issue(user.id, { userAgent: 'v1-api' });
    return { userId: user.id, ...tokens };
  }

  /**
   * Sign in with Google (PRD §9.1, questions round oauth1).
   *
   * **No email code follows this.** The OTP exists to prove the person holds
   * the mailbox; a Google ID token carrying `email_verified` proves the same
   * thing with a stronger claim, so mailing a code to the address Google just
   * vouched for would verify nothing twice. The financial gate is untouched:
   * an enrolled authenticator still stands in front of every money movement,
   * and a withdrawal still needs a fresh code of its own (§8.4).
   *
   * Three paths meet here, and the middle one is the dangerous one:
   *
   * 1. The subject is already linked — sign in.
   * 2. The address belongs to an existing account — link it, and tell the
   *    owner by in-app message and email. The link is silent to them
   *    otherwise, and a silent new way into an account is how a takeover
   *    looks from the inside.
   * 3. Nobody owns the address — create the account, already verified.
   */
  async signInWithGoogle(idToken: string) {
    const identity = await this.google.verifyIdToken(idToken);
    const email = identity.email.trim().toLowerCase();

    if (!identity.sub || !email) {
      throw new UnauthorizedException(
        'Google returned an incomplete identity.',
      );
    }

    /**
     * Without this, anyone who can set an unverified address on a throwaway
     * Google account owns whichever account here holds that address. It is
     * the single check that makes linking by email safe at all.
     */
    if (!identity.emailVerified) {
      throw new UnauthorizedException(
        'That Google account has not verified its email address.',
      );
    }

    const now = new Date();

    /**
     * A refusal must leave no trace. Checking the account's status inside
     * the transaction means a suspended account is turned away before
     * anything is written — rather than linked, notified, and only then
     * refused a session.
     */
    const refuseIfClosed = (status: string) => {
      if (status === 'SUSPENDED' || status === 'CLOSED') {
        throw new UnauthorizedException('That account is not active.');
      }
    };

    const result = await this.db.transaction(async (tx) => {
      const [linked] = await tx
        .select({ id: schema.user.id, status: schema.user.status })
        .from(schema.user)
        .where(eq(schema.user.googleSub, identity.sub))
        .limit(1);
      if (linked) {
        refuseIfClosed(linked.status);
        return { ...linked, created: false };
      }

      const [existing] = await tx
        .select({
          id: schema.user.id,
          status: schema.user.status,
          googleSub: schema.user.googleSub,
          emailVerifiedAt: schema.user.emailVerifiedAt,
        })
        .from(schema.user)
        .where(eq(schema.user.email, email))
        .limit(1);

      if (existing) {
        refuseIfClosed(existing.status);

        /**
         * The address is already linked to a different Google account. That
         * is a reassigned Workspace address, and taking the link over would
         * hand the new holder the previous holder's money. Support unlinks
         * it deliberately or not at all.
         */
        if (existing.googleSub && existing.googleSub !== identity.sub) {
          throw new UnauthorizedException(
            'That email is already linked to a different Google account.',
          );
        }

        await tx
          .update(schema.user)
          .set({
            googleSub: identity.sub,
            googleLinkedAt: now,
            // Google vouched for the address, so an account still waiting on
            // its registration code is verified by this.
            emailVerifiedAt: existing.emailVerifiedAt ?? now,
            status:
              existing.status === 'PENDING_VERIFICATION'
                ? 'ACTIVE'
                : existing.status,
            updatedAt: now,
          })
          .where(eq(schema.user.id, existing.id));

        await this.notifications.post(
          {
            userId: existing.id,
            type: 'SECURITY',
            title: 'Google sign-in was linked to your account',
            body: `Your account can now be opened with the Google account for ${email}. If this was not you, change your password and contact support.`,
            email: true,
          },
          tx,
        );

        return { id: existing.id, status: existing.status, created: false };
      }

      const [created] = await tx
        .insert(schema.user)
        .values({
          email,
          // No password, rather than one nobody knows — see the schema.
          displayName: identity.name?.trim() || email.split('@')[0],
          status: 'ACTIVE',
          emailVerifiedAt: now,
          googleSub: identity.sub,
          googleLinkedAt: now,
        })
        .returning({ id: schema.user.id, status: schema.user.status });

      return { ...created, created: true };
    });

    if (result.created) await this.grantCustomerRole(result.id);

    await this.db
      .update(schema.user)
      .set({ lastLoginAt: now })
      .where(eq(schema.user.id, result.id));

    const tokens = await this.sessions.issue(result.id, {
      userAgent: 'v1-api-google',
    });
    return { userId: result.id, ...tokens };
  }

  /** What `GET /v1/auth/google/config` answers, so the button can hide itself. */
  googleConfig() {
    return {
      configured: this.google.isConfigured(),
      clientId: this.google.clientId(),
    };
  }

  /**
   * Every self-service account is a customer. Shared by password
   * registration and Google sign-in so the two cannot drift.
   */
  private async grantCustomerRole(userId: string): Promise<void> {
    const [customerRole] = await this.db
      .select({ id: schema.role.id })
      .from(schema.role)
      .where(eq(schema.role.name, 'CUSTOMER'))
      .limit(1);

    if (customerRole) {
      await this.db
        .insert(schema.userRole)
        .values({ userId, roleId: customerRole.id })
        .onConflictDoNothing();
    }
  }

  private async byEmail(email: string) {
    const [row] = await this.db
      .select({ id: schema.user.id, email: schema.user.email })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1);

    if (!row) {
      // Same answer as a wrong code, for the same reason.
      throw new UnauthorizedException('Invalid code. Ask for a new one.');
    }
    return row;
  }

  async me(userId: string) {
    const [row] = await this.db
      .select({
        id: schema.user.id,
        email: schema.user.email,
        displayName: schema.user.displayName,
        emailVerifiedAt: schema.user.emailVerifiedAt,
        mfaEnrolledAt: schema.user.mfaEnrolledAt,
      })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);

    const roles = await this.db
      .select({ name: schema.role.name })
      .from(schema.userRole)
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(eq(schema.userRole.userId, userId));

    return {
      ...row,
      emailVerified: Boolean(row?.emailVerifiedAt),
      // PRD §9.1: this is what decides whether money can move.
      canMoveMoney: Boolean(row?.emailVerifiedAt && row?.mfaEnrolledAt),
      // What the web shell routes on (PRD §9.2).
      roles: roles.map((r) => r.name).sort(),
      capabilities: [...(await this.capabilities.effective(userId))].sort(),
    };
  }

  async walletBalances(userId: string) {
    const accountId = await this.accounts.ensureAccount(userId, 'USDT');
    return this.balances.balances(accountId);
  }

  async denyCapability(
    userId: string,
    capability: CapabilityKey,
    reason: string,
  ) {
    await this.capabilities.deny(userId, capability, { actorId: null, reason });
    const auditId = await this.audit.record({
      actorId: null,
      action: 'CAPABILITY_DENY',
      entity: 'user',
      entityId: userId,
      reason,
      newValue: { capability, effect: 'DENY' },
    });
    return { denied: capability, auditId };
  }

  async grantCapability(
    userId: string,
    capability: CapabilityKey,
    reason: string,
  ) {
    await this.capabilities.grant(userId, capability, {
      actorId: null,
      reason,
    });
    const auditId = await this.audit.record({
      actorId: null,
      action: 'CAPABILITY_GRANT',
      entity: 'user',
      entityId: userId,
      reason,
      newValue: { capability, effect: 'ALLOW' },
    });
    return { granted: capability, auditId };
  }

  async auditTrail() {
    return this.db
      .select()
      .from(schema.auditLog)
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(50);
  }
}
