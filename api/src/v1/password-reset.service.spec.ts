import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import { GoogleOauthService } from '../auth/v1/google-oauth.service';
import { SessionService } from '../auth/v1/session.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { makeTestDb, type TestDb } from '../ledger/test-db';
import { NotificationService } from '../notifications/notification.service';
import { V1Service } from './v1.service';

/**
 * Self-service password reset (questions round pwreset1) against the real
 * database: what it proves is which rows move — the hash, the sessions, the
 * challenge — and a mock of PostgreSQL would prove none of it.
 */
const EMAIL = 'resetter@example.test';
const OLD_PASSWORD = 'Example!Pass1';
const NEW_PASSWORD = 'Example!Pass2';
const CODE = '246810';

describe('V1Service password reset', () => {
  let t: TestDb;
  let v1: V1Service;
  let sessions: SessionService;

  beforeAll(async () => {
    process.env.OTP_STATIC_DEV = CODE;
    t = makeTestDb();
    await t.reset();
    await build().seed();
  }, 60000);

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.pool.query(
      `TRUNCATE TABLE session, otp_challenge, user_role, "user"
       RESTART IDENTITY CASCADE`,
    );
    v1 = build();
  }, 30000);

  function build(): V1Service {
    sessions = new SessionService(t.db);
    return new V1Service(
      t.db,
      new AccountService(t.db),
      new BalanceService(t.db),
      new CapabilityService(t.db),
      sessions,
      new AuditService(t.db),
      new EmailOtpService(t.db),
      new GoogleOauthService(),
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

  /** A registered, verified account with a password and a live session. */
  async function signedUpUser() {
    await v1.register(EMAIL, OLD_PASSWORD, 'Resetter');
    await v1.verifyEmail(EMAIL, CODE);
    return userRow(EMAIL);
  }

  describe('asking for a code', () => {
    it('opens a reset challenge for an account that has a password', async () => {
      await signedUpUser();

      await expect(v1.requestPasswordReset(EMAIL)).resolves.toEqual({
        sent: true,
      });

      const [challenge] = await t.db
        .select()
        .from(schema.otpChallenge)
        .where(eq(schema.otpChallenge.purpose, 'RESET_PASSWORD'));
      expect(challenge.destination).toBe(EMAIL);
      expect(challenge.consumedAt).toBeNull();
    });

    /**
     * The same answer as an account that exists. Anything else turns this
     * route into the list of which addresses bank here.
     */
    it('answers an unknown address the same way, and opens nothing', async () => {
      await expect(
        v1.requestPasswordReset('stranger@example.test'),
      ).resolves.toEqual({ sent: true });

      const open = await t.db.select().from(schema.otpChallenge);
      expect(open).toHaveLength(0);
    });

    /** Q3: no password hash exists, so no code could ever lead to a sign-in. */
    it('tells a Google account to use the Google button', async () => {
      await t.db.insert(schema.user).values({
        email: 'google.person@example.test',
        passwordHash: null,
        displayName: 'Google Person',
        status: 'ACTIVE',
        googleSub: 'google-sub-reset',
      });

      await expect(
        v1.requestPasswordReset('google.person@example.test'),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('completing the reset', () => {
    it('replaces the password with the new one', async () => {
      await signedUpUser();
      await v1.requestPasswordReset(EMAIL);

      await expect(
        v1.resetPassword(EMAIL, CODE, NEW_PASSWORD),
      ).resolves.toEqual({ reset: true });

      const row = await userRow(EMAIL);
      await expect(
        bcrypt.compare(NEW_PASSWORD, row.passwordHash!),
      ).resolves.toBe(true);
      await expect(
        bcrypt.compare(OLD_PASSWORD, row.passwordHash!),
      ).resolves.toBe(false);
    });

    it('lets the new password start a sign-in, and refuses the old one', async () => {
      await signedUpUser();
      await v1.requestPasswordReset(EMAIL);
      await v1.resetPassword(EMAIL, CODE, NEW_PASSWORD);

      await expect(v1.login(EMAIL, NEW_PASSWORD)).resolves.toEqual({
        otpRequired: true,
      });
      await expect(v1.login(EMAIL, OLD_PASSWORD)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    /**
     * Q4. A reset is what someone does after losing control of a password;
     * a session issued before it may belong to whoever took it.
     */
    it('revokes every session that was open before it', async () => {
      const user = await signedUpUser();
      const live = await sessions.issue(user.id);
      await v1.requestPasswordReset(EMAIL);

      await v1.resetPassword(EMAIL, CODE, NEW_PASSWORD);

      await expect(sessions.rotate(live.refreshToken)).rejects.toThrow();
      const rows = await t.db
        .select()
        .from(schema.session)
        .where(eq(schema.session.userId, user.id));
      expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
    });

    /** The reset itself hands back no session: the new password signs in fresh. */
    it('issues no session of its own', async () => {
      const user = await signedUpUser();
      await v1.requestPasswordReset(EMAIL);

      const result = await v1.resetPassword(EMAIL, CODE, NEW_PASSWORD);

      expect(result).toEqual({ reset: true });
      const open = await t.db
        .select()
        .from(schema.session)
        .where(eq(schema.session.userId, user.id));
      expect(open.filter((r) => r.revokedAt === null)).toHaveLength(0);
    });

    it('refuses a wrong code and leaves the password alone', async () => {
      const before = (await signedUpUser()).passwordHash;
      await v1.requestPasswordReset(EMAIL);

      await expect(
        v1.resetPassword(EMAIL, '000000', NEW_PASSWORD),
      ).rejects.toThrow(/invalid/i);

      expect((await userRow(EMAIL)).passwordHash).toBe(before);
    });

    it('refuses the same code twice', async () => {
      await signedUpUser();
      await v1.requestPasswordReset(EMAIL);
      await v1.resetPassword(EMAIL, CODE, NEW_PASSWORD);

      await expect(
        v1.resetPassword(EMAIL, CODE, 'Example!Pass3'),
      ).rejects.toThrow(/invalid|new one/i);
    });

    /** A login code must not stand in for a reset code. */
    it('refuses a code issued for signing in', async () => {
      await signedUpUser();
      await v1.login(EMAIL, OLD_PASSWORD);

      await expect(
        v1.resetPassword(EMAIL, CODE, NEW_PASSWORD),
      ).rejects.toThrow(/invalid|new one/i);
    });
  });

  /** The OTP screen's resend serves this flow too. */
  it('resends the reset code against the open challenge', async () => {
    await signedUpUser();
    await v1.requestPasswordReset(EMAIL);

    await v1.resendOtp(EMAIL, 'RESET_PASSWORD');

    const rows = await t.db
      .select()
      .from(schema.otpChallenge)
      .where(eq(schema.otpChallenge.purpose, 'RESET_PASSWORD'));
    expect(rows).toHaveLength(2);
    await expect(
      v1.resetPassword(EMAIL, CODE, NEW_PASSWORD),
    ).resolves.toEqual({ reset: true });
  });
});
