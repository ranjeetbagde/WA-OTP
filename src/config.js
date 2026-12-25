import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';

const dataDir = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true });

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  jwtSecret: process.env.JWT_SECRET || 'wa-otp-dev-secret-change-me',
  dataDir,
  sessionsDir: path.join(dataDir, 'sessions'),
  dbPath: path.join(dataDir, 'wa-otp.db'),
  otp: {
    length: [4, 6].includes(Number(process.env.OTP_LENGTH)) ? Number(process.env.OTP_LENGTH) : 6,
    ttlSeconds: Number(process.env.OTP_TTL_SECONDS || 300),
    maxAttempts: Number(process.env.OTP_MAX_ATTEMPTS || 5),
    cooldownSeconds: Number(process.env.OTP_COOLDOWN_SECONDS || 60),
  },
  sender: {
    hourlyCap: Number(process.env.SENDER_HOURLY_CAP || 60),
    dailyCap: Number(process.env.SENDER_DAILY_CAP || 500),
    jitterMinMs: Number(process.env.SEND_JITTER_MIN_MS || 800),
    jitterMaxMs: Number(process.env.SEND_JITTER_MAX_MS || 3000),
  },
  smtp: {
    host: process.env.SMTP_HOST || '', port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '', pass: process.env.SMTP_PASS || '', from: process.env.SMTP_FROM || '',
  },
  twilio: {
    sid: process.env.TWILIO_ACCOUNT_SID || '', token: process.env.TWILIO_AUTH_TOKEN || '', from: process.env.TWILIO_FROM || '',
  },
};
