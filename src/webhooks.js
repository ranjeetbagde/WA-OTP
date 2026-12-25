import crypto from 'node:crypto';
import { logger } from './logger.js';

// Signed delivery-status webhook with retry (3 attempts, backoff).
export async function sendWebhook(app, event, payload) {
  if (!app?.webhook_url) return;
  const body = JSON.stringify({ event, app: app.slug, timestamp: new Date().toISOString(), data: payload });
  const signature = app.webhook_secret
    ? 'sha256=' + crypto.createHmac('sha256', app.webhook_secret).update(body).digest('hex') : '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(app.webhook_url, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-waotp-signature': signature, 'x-waotp-event': event },
        body, signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return;
      logger.warn({ status: res.status, attempt }, 'webhook non-2xx');
    } catch (e) { logger.warn({ err: e.message, attempt }, 'webhook failed'); }
    await new Promise(r => setTimeout(r, attempt * 2000));
  }
}
