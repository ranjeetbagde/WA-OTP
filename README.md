# WA-OTP by Ranjeet Bagde

![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)
![Node 22+](https://img.shields.io/badge/Node-22%2B-brightgreen.svg)
![Docker](https://img.shields.io/badge/Docker-ready-blue.svg)

A self-hosted WhatsApp OTP gateway. Run it on your own server and add OTP login to your apps — with no per-OTP charges.

> ⚠️ **Warning:** Messages are sent through Baileys, an unofficial WhatsApp Web client. The sender number can be restricted or banned. **Use a dedicated secondary number only — never your primary or business number.**

## Features

- **Multi-session** — multiple sender numbers linked by QR code or 8-digit pairing code, with auto-reconnect and least-used rotation
- **Anti-ban safeguards** — per-sender hourly and daily caps plus random jitter delays
- **Fallback chain** — if WhatsApp delivery fails, fall back to SMS (Twilio), then email (SMTP)
- **Apps and API keys** — a separate key per app (SHA-256 hashed, shown only once), with optional IP allowlist
- **OTP security** — expiry, maximum attempts, recipient cooldown, timing-safe verification, one-time use
- **Webhooks** — `otp.sent`, `otp.verified` and `otp.failed` events with HMAC signatures and automatic retries
- **Delivery status** — sent → delivered → read tracking via `/api/v1/status/:messageId`
- **SQLite storage** (built into Node, zero native dependencies), audit log, rate limiting and structured logging
- **Admin dashboard** — manage sessions and apps, view statistics and recent messages
- **PHP/Laravel SDK** included (`sdk/WaOtp.php`)
- **Docker** one-command setup

## Quick Start (Docker)

```bash
cp .env.example .env   # set ADMIN_PASSWORD and JWT_SECRET
docker compose up -d
# Dashboard: http://localhost:3000
```

## Quick Start (Node 22+)

```bash
npm install
cp .env.example .env
npm start
```

## Setup

1. Open the dashboard and log in with your admin password.
2. **Add Session** — enter a phone number to get a pairing code (WhatsApp → Linked Devices → Link with phone number), or scan the QR code instead.
3. **Create App** — enter a name to receive an API key. The key is shown only once, so save it immediately.
4. Call the API from your backend. Never expose the API key in frontend code or mobile apps.

```bash
curl -X POST http://localhost:3000/api/v1/send-otp \
  -H "X-Api-Key: waotp_..." -H "Content-Type: application/json" \
  -d '{"phone":"9876543210"}'

curl -X POST http://localhost:3000/api/v1/verify-otp \
  -H "X-Api-Key: waotp_..." -H "Content-Type: application/json" \
  -d '{"phone":"9876543210","otp":"123456"}'
```

### PHP SDK

```php
require 'sdk/WaOtp.php';
$wa = new WaOtp('http://localhost:3000', getenv('WAOTP_KEY'));
$wa->sendOtp('9876543210');
$wa->verifyOtp('9876543210', $_POST['otp']);
```

## Verifying Webhooks (Node)

```js
const crypto = require('crypto');
const sig = 'sha256=' + crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
// sig must equal req.headers['x-waotp-signature']
```

## Configuration

All settings live in `.env` — see `.env.example` for the full list. The SQLite database and WhatsApp session data are stored in `data/`; keep regular backups of this directory.

## License

MIT © Ranjeet Bagde
