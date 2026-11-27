import { logger } from './logger.ts';
import { sendMailOrThrow, sentMail } from './mailer.ts';

/**
 * Staff and owner notices (password resets, invites, new orders, low stock). They go out
 * through the Gmail account connected in Settings, or the server's SMTP_URL (see mailer.ts).
 */
export { sentMail };

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!to) return;
  try {
    await sendMailOrThrow(to, subject, text);
  } catch (e) {
    // email failure must never break an order or a request
    logger.error({ err: e, subject }, 'email failed');
  }
}

/** One-click WhatsApp link: staff open it and press send themselves. */
export function whatsappLink(phoneE164: string, message: string): string {
  return `https://wa.me/${phoneE164.replace(/^\+/, '')}?text=${encodeURIComponent(message)}`;
}
