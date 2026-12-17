import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../ledger/account.service';
import { renderOtpEmail } from '../../notifications/email-templates';
import {
  EMAIL_SENDER,
  LoggingEmailSender,
  type EmailSender,
} from './email-sender';

type Db = NodePgDatabase<typeof schema>;

const MAX_ATTEMPTS = 5;
const TTL_MINUTES = 10;

export type OtpPurpose = 'REGISTER' | 'LOGIN' | 'RESET_PASSWORD' | 'ADMIN_2FA';

/** How long a spent challenge is kept as evidence before it is purged. */
export const RETENTION_DAYS = 30;

/**
 * Checked at startup, not at first use (the reasoning in `chainConfigFrom`).
 *
 * `OTP_STATIC_DEV` makes every account share one sign-in code. That is what
 * `demo:seed` needs and what production must never have, and the only
 * reliable way to keep the two apart is to refuse to start.
 */
export function assertOtpConfig(
  env: Record<string, string | undefined> = process.env,
): void {
  if (env.NODE_ENV !== 'production') return;
  if (!env.OTP_STATIC_DEV?.trim()) return;

  throw new Error(
    'OTP_STATIC_DEV is set and NODE_ENV is production. That fixes every sign-in code to one value and opens the gate in front of every money operation. Refusing to start.',
  );
}

/**
 * One-time codes by email (PRD §9.1, revised 2026-11-21).
 *
 * Email rather than SMS: TRAI DLT registration is ₹5,900 and 7–10 working
 * days, and without a transactional alpha header an SMS code never reaches a
 * DND-registered number — which is most Indian mobiles. Email needs a domain
 * and DNS records, both of which this project needs anyway.
 *
 * The code is never returned in a response body, in any environment.
 */
@Injectable()
export class EmailOtpService {
  private readonly log = new Logger(EmailOtpService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    @Optional()
    @Inject(EMAIL_SENDER)
    private readonly mail: EmailSender = new LoggingEmailSender(),
  ) {}

  /**
   * From the CSPRNG, not `Math.random`.
   *
   * V8 implements `Math.random` as xorshift128+. Its state is recoverable
   * from a modest run of outputs, and outputs are free to collect — anyone
   * can request codes to their own address all day. Predicting the next code
   * then defeats the gate standing in front of every money operation
   * (PRD §9.1). `randomInt` is uniform over the range and costs nothing here.
   */
  private code(): string {
    const fixed = process.env.OTP_STATIC_DEV;
    if (fixed && fixed.trim()) return fixed.trim();
    return String(randomInt(100000, 1000000));
  }

  async request(userId: string, email: string, purpose: OtpPurpose) {
    const code = this.code();

    await this.db.insert(schema.otpChallenge).values({
      userId,
      destination: email.toLowerCase(),
      purpose,
      codeHash: await bcrypt.hash(code, 10),
      expiresAt: new Date(Date.now() + TTL_MINUTES * 60_000),
    });

    const rendered = renderOtpEmail({
      purpose,
      code,
      ttlMinutes: TTL_MINUTES,
      recipientEmail: email,
    });

    try {
      await this.mail.send(
        email,
        rendered.subject,
        rendered.text,
        rendered.html,
      );
    } catch (err) {
      // In non-production dev/demo setups using OTP_STATIC_DEV (blocked in
      // production by assertOtpConfig), do not fail login with HTTP 500 when
      // a sandbox email provider rejects `.test` demo addresses.
      if (process.env.OTP_STATIC_DEV?.trim()) {
        this.log.warn(
          `OTP email delivery failed for ${email} while OTP_STATIC_DEV is active; continuing dev login (${err instanceof Error ? err.message : String(err)}).`,
        );
      } else {
        throw err;
      }
    }

    return { sent: true as const };
  }

  /**
   * Drop challenges past the retention window (PRD §13.1).
   *
   * Nothing else deletes from this table, and a row is written per sign-in,
   * so without this it grows for the life of the system. Age alone decides:
   * an old challenge that was never consumed is no more useful as evidence
   * than one that was.
   */
  async purgeOlderThan(days: number = RETENTION_DAYS): Promise<number> {
    const rows = await this.db
      .delete(schema.otpChallenge)
      .where(
        lt(
          schema.otpChallenge.createdAt,
          sql`now() - (${String(days)} || ' days')::interval`,
        ),
      )
      .returning({ id: schema.otpChallenge.id });

    return rows.length;
  }

  /**
   * Consumes the code. Throws unless it is the open challenge for this
   * address and purpose.
   */
  async consume(
    userId: string,
    email: string,
    purpose: OtpPurpose,
    code: string,
  ): Promise<void> {
    const [challenge] = await this.db
      .select()
      .from(schema.otpChallenge)
      .where(
        and(
          eq(schema.otpChallenge.userId, userId),
          eq(schema.otpChallenge.destination, email.toLowerCase()),
          eq(schema.otpChallenge.purpose, purpose),
          isNull(schema.otpChallenge.consumedAt),
        ),
      )
      .orderBy(desc(schema.otpChallenge.createdAt))
      .limit(1);

    if (!challenge) {
      throw new BadRequestException('Invalid code. Ask for a new one.');
    }
    if (challenge.attempts >= MAX_ATTEMPTS) {
      throw new HttpException(
        'Too many attempts. Request a new code before trying again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException(
        'That code has expired. Ask for a new one.',
      );
    }

    if (!(await bcrypt.compare(code, challenge.codeHash))) {
      await this.db
        .update(schema.otpChallenge)
        .set({ attempts: challenge.attempts + 1 })
        .where(eq(schema.otpChallenge.id, challenge.id));
      throw new BadRequestException('Invalid code.');
    }

    await this.db
      .update(schema.otpChallenge)
      .set({ consumedAt: new Date() })
      .where(eq(schema.otpChallenge.id, challenge.id));
  }
}
