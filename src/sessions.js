// Multi-session WhatsApp manager (Baileys). Each session = one sender number.
// NOTE: Baileys is unofficial WhatsApp Web. Use a dedicated secondary number;
// the number can be restricted/banned by WhatsApp. Never use a primary/business number.
import path from 'node:path';
import fs from 'node:fs';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { config } from './config.js';
import { logger } from './logger.js';
import { db, id, now } from './db.js';

const sessions = new Map(); // id -> { sock, status, phone, qr, pairingCode, sentHour:[], sentDay:[], lastUsed }
const silent = logger.child({}); silent.level = 'silent';

function prune(arr, windowMs) { const t = now() - windowMs; while (arr.length && arr[0] < t) arr.shift(); }
function underCap(s) {
  prune(s.sentHour, 3600e3); prune(s.sentDay, 86400e3);
  return s.sentHour.length < config.sender.hourlyCap && s.sentDay.length < config.sender.dailyCap;
}

export async function startSession(sessionId, phoneForPairing = '') {
  if (sessions.get(sessionId)?.status === 'connected') return sessions.get(sessionId);
  const dir = path.join(config.sessionsDir, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  const sock = makeWASocket({ version, auth: state, logger: silent, printQRInTerminal: false, browser: ['WA-OTP', 'Chrome', '1.0'] });
  const s = { sock, status: 'connecting', phone: phoneForPairing || '', qr: null, pairingCode: null, sentHour: [], sentDay: [], lastUsed: 0, reconnects: 0 };
  sessions.set(sessionId, s);
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async (u) => {
    if (u.qr) s.qr = await QRCode.toDataURL(u.qr).catch(() => null);
    if (u.connection === 'open') { s.status = 'connected'; s.qr = null; s.phone = sock.user?.id?.split(':')[0] || s.phone; logger.info({ sessionId, phone: s.phone }, 'session connected'); }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      s.status = 'disconnected';
      if (code === DisconnectReason.loggedOut) { s.status = 'logged_out'; logger.warn({ sessionId }, 'session logged out'); return; }
      // auto-reconnect with backoff
      s.reconnects++;
      const wait = Math.min(60_000, 3000 * s.reconnects);
      logger.warn({ sessionId, code, wait }, 'session closed, reconnecting');
      setTimeout(() => startSession(sessionId, s.phone).catch(e => logger.error(e)), wait).unref();
    }
  });
  // Delivery receipts -> update message status
  sock.ev.on('messages.update', (updates) => {
    for (const u of updates) {
      const st = u.update?.status;
      const map = { 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' };
      if (u.key?.id && map[st]) db.prepare('UPDATE messages SET status=?, updated_at=? WHERE id=?').run(map[st], now(), u.key.id);
    }
  });
  if (phoneForPairing && !state.creds.registered) {
    await new Promise(r => setTimeout(r, 2500));
    try { s.pairingCode = await sock.requestPairingCode(phoneForPairing.replace(/\D/g, '')); }
    catch (e) { logger.warn({ err: e.message }, 'pairing code failed, use QR'); }
  }
  return s;
}

export function listSessions() {
  return [...sessions.entries()].map(([sid, s]) => ({
    id: sid, status: s.status, phone: s.phone, qr: s.qr, pairingCode: s.pairingCode,
    sentLastHour: s.sentHour.length, sentLastDay: s.sentDay.length, reconnects: s.reconnects,
  }));
}
export async function removeSession(sessionId) {
  const s = sessions.get(sessionId);
  try { await s?.sock?.logout(); } catch {}
  try { s?.sock?.end(); } catch {}
  sessions.delete(sessionId);
  fs.rmSync(path.join(config.sessionsDir, sessionId), { recursive: true, force: true });
}
// Restore sessions saved on disk at boot.
export async function restoreSessions() {
  for (const name of fs.readdirSync(config.sessionsDir)) {
    if (fs.existsSync(path.join(config.sessionsDir, name, 'creds.json')))
      startSession(name).catch(e => logger.error({ err: e.message, name }, 'restore failed'));
  }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Send via least-recently-used connected session under caps, with jitter.
export async function sendWhatsApp(phone, text) {
  const ready = [...sessions.entries()].filter(([, s]) => s.status === 'connected' && underCap(s))
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  if (!ready.length) throw new Error('no_sender_available');
  const [sessionId, s] = ready[0];
  const jitter = config.sender.jitterMinMs + Math.random() * Math.max(0, config.sender.jitterMaxMs - config.sender.jitterMinMs);
  await sleep(jitter);
  const jid = phone.replace(/\D/g, '') + '@s.whatsapp.net';
  const sent = await s.sock.sendMessage(jid, { text });
  s.sentHour.push(now()); s.sentDay.push(now()); s.lastUsed = now();
  return { sessionId, messageId: sent?.key?.id || id() };
}
export function health() {
  const list = listSessions();
  return { sessions: list.length, connected: list.filter(s => s.status === 'connected').length, detail: list.map(({ qr, ...rest }) => rest) };
}
