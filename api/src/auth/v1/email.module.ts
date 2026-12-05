import { Global, Logger, Module } from '@nestjs/common';
import {
  EMAIL_SENDER,
  type EmailSender,
  LoggingEmailSender,
} from './email-sender';
import { ResendEmailSender } from './resend-email-sender';

/** Without a verified domain, Resend accepts only this sender. */
const SHARED_SENDER = 'FundFusion <onboarding@resend.dev>';

export function emailSenderFrom(
  env: Record<string, string | undefined> = process.env,
): EmailSender {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return new LoggingEmailSender();

  const from = env.MAIL_FROM?.trim() || SHARED_SENDER;
  if (from === SHARED_SENDER) {
    // Not a warning about configuration — a warning about what will happen.
    // On the shared sender every address except the account owner's is
    // refused, and the outbox will dead-letter each one on first sight.
    new Logger('Email').warn(
      `No MAIL_FROM set, so mail goes out as ${SHARED_SENDER}. Resend will refuse every recipient except the address that owns the API key.`,
    );
  }
  return new ResendEmailSender({ apiKey, from });
}

/**
 * One binding for `EMAIL_SENDER`, for the whole process.
 *
 * It was previously declared twice — once in `V1Module` for the sign-in OTP
 * and once in `NotificationsModule` for receipts. Two declarations is one
 * more than it takes to put a real provider behind the receipts while the
 * OTP, which is the financial gate, quietly keeps writing codes to a log.
 * Global, so there is exactly one.
 */
@Global()
@Module({
  providers: [{ provide: EMAIL_SENDER, useFactory: () => emailSenderFrom() }],
  exports: [EMAIL_SENDER],
})
export class EmailModule {}
