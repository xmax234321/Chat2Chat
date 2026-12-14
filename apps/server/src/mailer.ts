import nodemailer from 'nodemailer';
import { config } from './config.js';

export interface MailPayload {
  to: string;
  subject: string;
  text: string;
}

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (!config.smtp.host) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user
        ? { user: config.smtp.user, pass: config.smtp.pass }
        : undefined,
    });
  }
  return transporter;
}

/** Sends email via SMTP when configured; otherwise prints to the console (dev mailer). */
export async function sendMail(payload: MailPayload): Promise<'smtp' | 'console'> {
  const tx = getTransporter();
  if (!tx) {
    console.log('\n========== DEV MAILER ==========');
    console.log(`To: ${payload.to}`);
    console.log(`Subject: ${payload.subject}`);
    console.log(payload.text);
    console.log('================================\n');
    return 'console';
  }
  await tx.sendMail({
    from: config.smtp.from,
    to: payload.to,
    subject: payload.subject,
    text: payload.text,
  });
  return 'smtp';
}

export async function sendVerificationEmail(options: {
  email: string;
  code: string;
  link: string;
}): Promise<'smtp' | 'console'> {
  return sendMail({
    to: options.email,
    subject: 'Chat2Chat email verification',
    text: [
      'Verify your Chat2Chat account.',
      '',
      `One-time code: ${options.code}`,
      `Or open this link: ${options.link}`,
      '',
      'The code expires in 15 minutes.',
    ].join('\n'),
  });
}
