import nodemailer from 'nodemailer';
import { config } from '../config';
import { logger } from '../lib/logger';

export interface Mail { to: string; subject: string; text: string; messageId: string }
export interface Mailer { readonly kind: 'smtp' | 'console-mock'; send(m: Mail): Promise<void> }

class SmtpMailer implements Mailer {
  readonly kind = 'smtp' as const;
  private t = nodemailer.createTransport({ url: config.SMTP_URL!, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000 } as any);
  async send(m: Mail) { await this.t.sendMail({ from: config.MAIL_FROM, to: m.to, subject: m.subject, text: m.text, messageId: `<${m.messageId}@app>` }); }
}
/** MOCK: used when SMTP_URL is not configured. It logs instead of sending. Never counts as a real integration. */
class ConsoleMailer implements Mailer {
  readonly kind = 'console-mock' as const;
  async send(m: Mail) { logger.info({ to: m.to, subject: m.subject, mock: true }, 'MOCK email (SMTP_URL not configured)'); }
}
let current: Mailer | undefined;
export const getMailer = (): Mailer => (current ??= config.SMTP_URL ? new SmtpMailer() : new ConsoleMailer());
export const setMailer = (m: Mailer | undefined) => { current = m; };
