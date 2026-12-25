import crypto from 'node:crypto';
import { config } from './config.js';
import { findAppByApiKey } from './db.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function signAdminToken() {
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ role: 'admin', exp: Math.floor(Date.now() / 1000) + 12 * 3600 });
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
export function requireAdmin(req, res, next) {
  if (!config.adminPassword) return res.status(503).json({ error: 'admin_password_not_set' });
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const [head, body, sig] = token.split('.');
  if (!head || !body || !sig) return res.status(401).json({ error: 'unauthorized' });
  const expect = crypto.createHmac('sha256', config.jwtSecret).update(`${head}.${body}`).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return res.status(401).json({ error: 'unauthorized' });
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (payload.exp < Date.now() / 1000) return res.status(401).json({ error: 'token_expired' });
  next();
}
export function checkAdminPassword(given) {
  if (!config.adminPassword || !given) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(config.adminPassword);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// API key auth + optional IP allowlist per app.
export function requireApiKey(req, res, next) {
  const key = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!key) return res.status(401).json({ error: 'missing_api_key' });
  const app = findAppByApiKey(key);
  if (!app) return res.status(401).json({ error: 'invalid_api_key' });
  if (app.ip_allowlist?.trim()) {
    const allowed = app.ip_allowlist.split(',').map(s => s.trim());
    const ip = (req.ip || '').replace('::ffff:', '');
    if (!allowed.includes(ip)) return res.status(403).json({ error: 'ip_not_allowed' });
  }
  req.app_ = app; next();
}
