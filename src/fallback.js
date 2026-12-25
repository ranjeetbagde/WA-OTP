// Fallback chain: WhatsApp -> SMS (Twilio) -> Email (SMTP). All optional.
import net from 'node:net';
import tls from 'node:tls';
import { config } from './config.js';
import { logger } from './logger.js';

export async function sendSms(phone, text) {
  const { sid, token, from } = config.twilio;
  if (!sid || !token || !from) throw new Error('sms_not_configured');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: '+' + phone, From: from, Body: text.replaceAll('*', '') }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error('sms_failed_' + res.status);
  return { messageId: (await res.json()).sid };
}

// Minimal SMTP client (AUTH LOGIN) to avoid extra dependency.
export function sendEmail(to, subject, text) {
  const { host, port, user, pass, from } = config.smtp;
  if (!host || !from) return Promise.reject(new Error('email_not_configured'));
  return new Promise((resolve, reject) => {
    const sock = port === 465 ? tls.connect(port, host) : net.connect(port, host);
    let step = 0; const cmds = [
      `EHLO wa-otp`, ...(user ? ['AUTH LOGIN', Buffer.from(user).toString('base64'), Buffer.from(pass).toString('base64')] : []),
      `MAIL FROM:<${from}>`, `RCPT TO:<${to}>`, 'DATA',
      `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text.replaceAll('*', '')}\r\n.`,
      'QUIT',
    ];
    sock.setTimeout(10000, () => { sock.destroy(); reject(new Error('smtp_timeout')); });
    sock.on('data', (buf) => {
      const line = buf.toString();
      if (/^[45]\d\d/.test(line) && step > 0) { sock.destroy(); return reject(new Error('smtp_' + line.slice(0, 60))); }
      if (step < cmds.length) sock.write(cmds[step++] + '\r\n');
      else { sock.end(); resolve({ messageId: 'email-' + Date.now() }); }
    });
    sock.on('error', reject);
  });
}
export function fallbackConfigured() {
  return { sms: !!(config.twilio.sid && config.twilio.token), email: !!(config.smtp.host && config.smtp.from) };
}
