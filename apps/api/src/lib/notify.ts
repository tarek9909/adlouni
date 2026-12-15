import { logger } from './logger.ts';
import { emailMode, sendMailOrThrow, sentMail } from './mailer.ts';

/**
 * Staff and owner notices (password resets, invites, new orders, low stock). They go out
 * through the Gmail account connected in Settings, or the server's SMTP_URL (see mailer.ts).
 */
export { sentMail };

/**
 * Never throws (an email failure must never break an order or a request) and says whether the
 * mail really went out: false with no address, when no email is set up (nothing leaves the
 * server, so the caller can show the link instead) or when sending failed.
 */
export async function sendMail(to: string, subject: string, text: string): Promise<{ sent: boolean }> {
  if (!to) return { sent: false };
  try {
    const mode = await emailMode();
    await sendMailOrThrow(to, subject, text);
    return { sent: mode !== 'off' };
  } catch (e) {
    logger.error({ err: e, subject }, 'email failed');
    return { sent: false };
  }
}

/** One-click WhatsApp link: staff open it and press send themselves. */
export function whatsappLink(phoneE164: string, message: string): string {
  return `https://wa.me/${phoneE164.replace(/^\+/, '')}?text=${encodeURIComponent(message)}`;
}
