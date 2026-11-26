import nodemailer from 'nodemailer';
import { config } from '../config.ts';
import { logger } from './logger.ts';

/**
 * Email goes only to the owner and staff (TRD section 17). In development and tests
 * SMTP_URL=json keeps messages in memory instead of sending them.
 */
const transport =
  config.SMTP_URL === 'json' ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport(config.SMTP_URL);

export const sentMail: Array<{ to: string; subject: string; text: string }> = [];

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!to) return;
  try {
    await transport.sendMail({ from: config.MAIL_FROM, to, subject, text });
    if (config.SMTP_URL === 'json') {
      sentMail.push({ to, subject, text });
      if (sentMail.length > 200) sentMail.shift();
    }
  } catch (e) {
    // email failure must never break an order or a request
    logger.error({ err: e, subject }, 'email failed');
  }
}

/** One-click WhatsApp link: staff open it and press send themselves. */
export function whatsappLink(phoneE164: string, message: string): string {
  return `https://wa.me/${phoneE164.replace(/^\+/, '')}?text=${encodeURIComponent(message)}`;
}
