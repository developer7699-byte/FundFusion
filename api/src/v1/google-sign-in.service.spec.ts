import { UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import {
  GoogleOauthService,
  type GoogleIdentity,
} from '../auth/v1/google-oauth.service';
import { SessionService } from '../auth/v1/session.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { makeTestDb, type TestDb } from '../ledger/test-db';
import { NotificationService } from '../notifications/notification.service';
import { V1Service } from './v1.service';

/**
 * Google sign-in against the real database (questions round oauth1).
 *
 * The unique indexes on `email` and `google_sub` are half of what makes
 * linking safe, so this runs on PostgreSQL rather than a mock of it.
 *
 * Only the call to Google is stubbed — nothing else here may reach the
 * network, and a test that could sign in with a real Google account would be
 * testing Google.
 */
class StubGoogle extends GoogleOauthService {
  identity: GoogleIdentity = {
    sub: 'google-sub-1',
    email: 'new.person@example.test',
    emailVerified: true,
    name: 'New Person',
  };

  verifyIdToken(): Promise<GoogleIdentity> {
    return Promise.resolve(this.identity);
  }
}

describe('V1Service.signInWithGoogle (PRD §9.1)', () => {
  let t: TestDb;
  let google: StubGoogle;
  let v1: V1Service;

  beforeAll(async () => {
    t = makeTestDb();
    await t.reset();
    await build().seed();
  });

  afterAll(async () => {
    await t.close();
  });

  /**
   * Only the account tables, so the reference data `seed()` writes survives
   * the whole file. Seeding per test is several hundred round trips, which
   * under a parallel worker is enough to time the hook out.
   */
  beforeEach(async () => {
    await t.pool.query(
      `TRUNCATE TABLE session, otp_challenge, user_role, "user"
       RESTART IDENTITY CASCADE`,
    );
    v1 = build();
  });

  function build(): V1Service {
    google = new StubGoogle();
    return new V1Service(
      t.db,
      new AccountService(t.db),
      new BalanceService(t.db),
      new CapabilityService(t.db),
      new SessionService(t.db),
      new AuditService(t.db),
      new EmailOtpService(t.db),
      google,
      new NotificationService(t.db),
    );
  }

  async function userRow(email: string) {
    const [row] = await t.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, email));
    return row;
  }

  it('creates a verified, active account with no password at all', async () => {
    const session = await v1.signInWithGoogle('token');

    const row = await userRow('new.person@example.test');
    expect(row.status).toBe('ACTIVE');
    expect(row.emailVerifiedAt).not.toBeNull();
    expect(row.googleSub).toBe('google-sub-1');
    expect(row.displayName).toBe('New Person');
    // The point of the nullable column: no hash exists for anyone to guess.
    expect(row.passwordHash).toBeNull();
    expect(session.userId).toBe(row.id);
    expect(session.accessToken).toEqual(expect.any(String));
  });

  it('makes the new account a customer', async () => {
    const { userId } = await v1.signInWithGoogle('token');
    const me = await v1.me(userId);
    expect(me.roles).toContain('CUSTOMER');
  });

  it('signs the same person in again without making a second account', async () => {
    const first = await v1.signInWithGoogle('token');
    const second = await v1.signInWithGoogle('token');

    expect(second.userId).toBe(first.userId);
    const rows = await t.db.select().from(schema.user);
    expect(rows).toHaveLength(1);
  });

  it('follows the subject, not the address, when Google reports a new email', async () => {
    const { userId } = await v1.signInWithGoogle('token');
    google.identity = { ...google.identity, email: 'renamed@example.test' };

    const again = await v1.signInWithGoogle('token');
    expect(again.userId).toBe(userId);
    const rows = await t.db.select().from(schema.user);
    expect(rows).toHaveLength(1);
  });

  describe('an address that already has a password account', () => {
    const email = 'already.here@example.test';

    beforeEach(async () => {
      await v1.register(email, 'Example!Pass1', 'Already Here');
      google.identity = { ...google.identity, email };
    });

    it('links Google to that account rather than making a second one', async () => {
      const { userId } = await v1.signInWithGoogle('token');

      const row = await userRow(email);
      expect(userId).toBe(row.id);
      expect(row.googleSub).toBe('google-sub-1');
      expect(row.googleLinkedAt).not.toBeNull();
      // The password still works; the account now has two ways in.
      expect(row.passwordHash).not.toBeNull();
    });

    it('tells the owner, by in-app message and by email', async () => {
      await v1.signInWithGoogle('token');

      const [note] = await t.db.select().from(schema.notification);
      expect(note.type).toBe('SECURITY');
      expect(note.title).toMatch(/google/i);
      // A silent link is the one that looks like a takeover from the inside.
      expect(note.emailState).toBe('PENDING');
    });

    it('verifies the address that was still waiting on its registration code', async () => {
      const row = await userRow(email);
      expect(row.emailVerifiedAt).toBeNull();
      expect(row.status).toBe('PENDING_VERIFICATION');

      await v1.signInWithGoogle('token');

      const linked = await userRow(email);
      expect(linked.emailVerifiedAt).not.toBeNull();
      expect(linked.status).toBe('ACTIVE');
    });

    it('sends the password holder to the Google button instead of a reset loop', async () => {
      await v1.signInWithGoogle('token');
      await t.db
        .update(schema.user)
        .set({ passwordHash: null })
        .where(eq(schema.user.email, email));

      await expect(v1.login(email, 'Example!Pass1')).rejects.toThrow(/Google/i);
    });
  });

  /**
   * A Workspace address can be handed to a new person while the address
   * itself stays the same. Linking on the address alone would give that
   * person the previous holder's account, so a second subject claiming an
   * already-linked address is refused rather than silently taking it over.
   */
  it('refuses a different Google account claiming an already-linked address', async () => {
    const { userId } = await v1.signInWithGoogle('token');
    google.identity = { ...google.identity, sub: 'google-sub-2' };

    await expect(v1.signInWithGoogle('token')).rejects.toThrow(
      /different Google account/i,
    );
    const row = await userRow('new.person@example.test');
    expect(row.id).toBe(userId);
    expect(row.googleSub).toBe('google-sub-1');
  });

  it('refuses an unverified Google address', async () => {
    google.identity = { ...google.identity, emailVerified: false };

    await expect(v1.signInWithGoogle('token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    // Nothing was created on the way to the refusal.
    expect(await t.db.select().from(schema.user)).toHaveLength(0);
  });

  it('refuses a suspended account and issues it no session', async () => {
    const { userId } = await v1.signInWithGoogle('token');
    await t.db
      .update(schema.user)
      .set({ status: 'SUSPENDED' })
      .where(eq(schema.user.id, userId));

    await expect(v1.signInWithGoogle('token')).rejects.toThrow(/not active/i);
    const sessions = await t.db.select().from(schema.session);
    expect(sessions).toHaveLength(1);
  });

  it('reports whether Google is configured, without inventing a client id', () => {
    delete process.env.GOOGLE_CLIENT_ID;
    expect(v1.googleConfig()).toEqual({ configured: false, clientId: '' });
  });
});
