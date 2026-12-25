// SQLite storage via Node's built-in node:sqlite (Node 22+). No native deps.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { config } from './config.js';

export const db = new DatabaseSync(config.dbPath);
db.exec(`
CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
  template TEXT NOT NULL DEFAULT 'Your OTP is {otp}. Valid for {minutes} minutes. Do not share it with anyone.',
  webhook_url TEXT, webhook_secret TEXT, ip_allowlist TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL, label TEXT DEFAULT '', created_at INTEGER NOT NULL, last_used_at INTEGER
);
CREATE TABLE IF NOT EXISTS otps (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL, phone TEXT NOT NULL, otp_hash TEXT NOT NULL,
  channel TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'sent',
  attempts INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, app_id TEXT, session_id TEXT, phone TEXT NOT NULL, channel TEXT NOT NULL,
  status TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otps_app_phone ON otps(app_id, phone, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
`);

export const id = () => crypto.randomUUID();
export const now = () => Date.now();
export const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

export function audit(actor, action, detail = '') {
  db.prepare('INSERT INTO audit(actor,action,detail,created_at) VALUES(?,?,?,?)').run(actor, action, String(detail).slice(0, 500), now());
}
export function getAppBySlug(slug) { return db.prepare('SELECT * FROM apps WHERE slug=?').get(slug); }
export function getAppById(appId) { return db.prepare('SELECT * FROM apps WHERE id=?').get(appId); }
export function findAppByApiKey(rawKey) {
  const row = db.prepare(`SELECT a.*, k.id AS key_id FROM api_keys k JOIN apps a ON a.id=k.app_id WHERE k.key_hash=?`).get(sha256(rawKey));
  if (row) db.prepare('UPDATE api_keys SET last_used_at=? WHERE id=?').run(now(), row.key_id);
  return row || null;
}
export function createApiKey(appId, label = '') {
  const raw = 'waotp_' + crypto.randomBytes(24).toString('hex');
  const keyId = id();
  db.prepare('INSERT INTO api_keys(id,app_id,key_hash,label,created_at) VALUES(?,?,?,?,?)').run(keyId, appId, sha256(raw), label, now());
  return { id: keyId, key: raw }; // shown once, only hash stored
}
