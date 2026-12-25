import crypto from 'node:crypto';
import { config } from './config.js';
import { db, id, now, sha256 } from './db.js';

export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return '91' + digits; // default India
  return digits;
}
export function generateOtp(length = config.otp.length) {
  const min = 10 ** (length - 1), max = 10 ** length;
  return String(crypto.randomInt(min, max));
}
export function renderTemplate(template, { otp, appName }) {
  return String(template || '')
    .replaceAll('{otp}', `*${otp}*`)
    .replaceAll('{app}', appName || '')
    .replaceAll('{minutes}', String(Math.max(1, Math.round(config.otp.ttlSeconds / 60))));
}
// Returns seconds left if recipient is in cooldown, else 0.
export function cooldownLeft(appId, phone) {
  const last = db.prepare('SELECT created_at FROM otps WHERE app_id=? AND phone=? ORDER BY created_at DESC LIMIT 1').get(appId, phone);
  if (!last) return 0;
  const left = Math.ceil((last.created_at + config.otp.cooldownSeconds * 1000 - now()) / 1000);
  return left > 0 ? left : 0;
}
export function saveOtp(appId, phone, otp, channel) {
  const otpId = id();
  db.prepare('INSERT INTO otps(id,app_id,phone,otp_hash,channel,expires_at,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(otpId, appId, phone, sha256(otp), channel, now() + config.otp.ttlSeconds * 1000, now());
  return otpId;
}
export function verifyOtp(appId, phone, code) {
  const row = db.prepare("SELECT * FROM otps WHERE app_id=? AND phone=? AND status='sent' ORDER BY created_at DESC LIMIT 1").get(appId, phone);
  if (!row) return { ok: false, error: 'no_active_otp' };
  if (row.expires_at < now()) { db.prepare("UPDATE otps SET status='expired' WHERE id=?").run(row.id); return { ok: false, error: 'otp_expired' }; }
  if (row.attempts >= config.otp.maxAttempts) { db.prepare("UPDATE otps SET status='locked' WHERE id=?").run(row.id); return { ok: false, error: 'too_many_attempts' }; }
  const match = crypto.timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(row.otp_hash));
  if (!match) {
    db.prepare('UPDATE otps SET attempts=attempts+1 WHERE id=?').run(row.id);
    return { ok: false, error: 'wrong_otp', attemptsLeft: config.otp.maxAttempts - row.attempts - 1 };
  }
  db.prepare("UPDATE otps SET status='verified' WHERE id=?").run(row.id);
  return { ok: true, otpId: row.id, channel: row.channel };
}
