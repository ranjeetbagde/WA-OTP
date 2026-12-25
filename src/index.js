// WA-OTP by Ranjeet Bagde — self-hosted WhatsApp OTP gateway.
import express from 'express';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { logger } from './logger.js';
import { db, id, now, audit, createApiKey, getAppBySlug } from './db.js';
import { normalizePhone, generateOtp, renderTemplate, cooldownLeft, saveOtp, verifyOtp } from './otp.js';
import { startSession, listSessions, removeSession, restoreSessions, sendWhatsApp, health } from './sessions.js';
import { sendSms, sendEmail, fallbackConfigured } from './fallback.js';
import { sendWebhook } from './webhooks.js';
import { signAdminToken, requireAdmin, checkAdminPassword, requireApiKey } from './auth.js';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => { const t = Date.now(); res.on('finish', () => logger.info({ method: req.method, url: req.url, status: res.statusCode, ms: Date.now() - t })); next(); });

const sendLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true });
const verifyLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true });
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10 });

app.get('/health', (_req, res) => res.json({ ok: true, service: 'wa-otp', version: '1.0.0', whatsapp: health(), fallback: fallbackConfigured() }));

// ---------- Public OTP API ----------
app.post('/api/v1/send-otp', sendLimiter, requireApiKey, async (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  const email = String(req.body?.email || '');
  if (phone.length < 10) return res.status(400).json({ error: 'invalid_phone' });
  const wait = cooldownLeft(req.app_.id, phone);
  if (wait) return res.status(429).json({ error: 'cooldown', retryAfterSeconds: wait });
  const otp = generateOtp();
  const text = renderTemplate(req.body?.template || req.app_.template, { otp, appName: req.app_.name });
  const channels = ['whatsapp', 'sms', 'email'];
  let lastError = '';
  for (const channel of channels) {
    try {
      let result;
      if (channel === 'whatsapp') result = await sendWhatsApp(phone, text);
      else if (channel === 'sms') result = await sendSms(phone, text);
      else { if (!email) continue; result = await sendEmail(email, `${req.app_.name} OTP`, text); }
      const otpId = saveOtp(req.app_.id, phone, otp, channel);
      db.prepare('INSERT INTO messages(id,app_id,session_id,phone,channel,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(result.messageId, req.app_.id, result.sessionId || null, phone, channel, 'sent', now(), now());
      audit(req.app_.slug, 'otp_sent', `${phone} via ${channel}`);
      sendWebhook(req.app_, 'otp.sent', { otpId, phone, channel, messageId: result.messageId });
      return res.json({ ok: true, otpId, channel, expiresInSeconds: config.otp.ttlSeconds });
    } catch (e) { lastError = e.message; logger.warn({ channel, err: e.message }, 'channel failed, trying next'); }
  }
  db.prepare('INSERT INTO messages(id,app_id,phone,channel,status,error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id(), req.app_.id, phone, 'none', 'failed', lastError, now(), now());
  sendWebhook(req.app_, 'otp.failed', { phone, error: lastError });
  return res.status(502).json({ error: 'delivery_failed', detail: lastError });
});

app.post('/api/v1/verify-otp', verifyLimiter, requireApiKey, (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  const code = String(req.body?.otp || '').replace(/\D/g, '');
  if (!phone || !code) return res.status(400).json({ error: 'phone_and_otp_required' });
  const result = verifyOtp(req.app_.id, phone, code);
  if (result.ok) sendWebhook(req.app_, 'otp.verified', { phone, otpId: result.otpId });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.get('/api/v1/status/:messageId', requireApiKey, (req, res) => {
  const row = db.prepare('SELECT id,phone,channel,status,created_at,updated_at FROM messages WHERE id=? AND app_id=?').get(req.params.messageId, req.app_.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  res.json(row);
});

// ---------- Admin API ----------
app.post('/api/admin/login', loginLimiter, (req, res) => {
  if (!checkAdminPassword(req.body?.password)) return res.status(401).json({ error: 'wrong_password' });
  audit('admin', 'login'); res.json({ token: signAdminToken() });
});
app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const day = now() - 86400e3;
  res.json({
    whatsapp: health(), fallback: fallbackConfigured(),
    apps: db.prepare('SELECT COUNT(*) c FROM apps').get().c,
    otpsToday: db.prepare('SELECT COUNT(*) c FROM otps WHERE created_at>?').get(day).c,
    verifiedToday: db.prepare("SELECT COUNT(*) c FROM otps WHERE created_at>? AND status='verified'").get(day).c,
    failedToday: db.prepare("SELECT COUNT(*) c FROM messages WHERE created_at>? AND status='failed'").get(day).c,
    recent: db.prepare('SELECT phone,channel,status,created_at FROM messages ORDER BY created_at DESC LIMIT 20').all(),
  });
});
app.get('/api/admin/sessions', requireAdmin, (_req, res) => res.json(listSessions()));
app.post('/api/admin/sessions', requireAdmin, async (req, res) => {
  const sessionId = String(req.body?.id || id()).replace(/[^a-zA-Z0-9_-]/g, '');
  const phone = normalizePhone(req.body?.phone || '');
  await startSession(sessionId, phone);
  audit('admin', 'session_start', sessionId);
  res.json({ id: sessionId, hint: phone ? 'pairing code aa raha hai, sessions list me dekho' : 'QR sessions list me milega' });
});
app.delete('/api/admin/sessions/:id', requireAdmin, async (req, res) => { await removeSession(req.params.id); audit('admin', 'session_remove', req.params.id); res.json({ ok: true }); });

app.get('/api/admin/apps', requireAdmin, (_req, res) =>
  res.json(db.prepare('SELECT id,name,slug,template,webhook_url,ip_allowlist,created_at FROM apps ORDER BY created_at DESC').all()));
app.post('/api/admin/apps', requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const slug = String(req.body?.slug || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!name || !slug) return res.status(400).json({ error: 'name_required' });
  if (getAppBySlug(slug)) return res.status(409).json({ error: 'slug_taken' });
  const appId = id();
  db.prepare('INSERT INTO apps(id,name,slug,template,webhook_url,webhook_secret,ip_allowlist,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(appId, name, slug, req.body?.template || 'Your OTP is {otp}. Valid for {minutes} minutes. Do not share it with anyone.',
      req.body?.webhookUrl || null, req.body?.webhookSecret || null, req.body?.ipAllowlist || '', now());
  const key = createApiKey(appId, 'default');
  audit('admin', 'app_create', slug);
  res.json({ id: appId, slug, apiKey: key.key, note: 'API key sirf abhi dikhegi, save kar lo' });
});
app.post('/api/admin/apps/:id/keys', requireAdmin, (req, res) => {
  const key = createApiKey(req.params.id, String(req.body?.label || ''));
  audit('admin', 'key_create', req.params.id); res.json({ apiKey: key.key, note: 'sirf abhi dikhegi' });
});
app.delete('/api/admin/apps/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM api_keys WHERE app_id=?').run(req.params.id);
  db.prepare('DELETE FROM apps WHERE id=?').run(req.params.id);
  audit('admin', 'app_delete', req.params.id); res.json({ ok: true });
});
app.get('/api/admin/audit', requireAdmin, (_req, res) =>
  res.json(db.prepare('SELECT actor,action,detail,created_at FROM audit ORDER BY id DESC LIMIT 100').all()));

// ---------- Dashboard ----------
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
app.use(express.static(publicDir));
app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));

restoreSessions().catch(e => logger.error(e));
app.listen(config.port, config.host, () => logger.info(`WA-OTP by Ranjeet Bagde listening on ${config.host}:${config.port}`));
