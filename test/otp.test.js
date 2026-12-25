import { test } from 'node:test';
import assert from 'node:assert';
process.env.DATA_DIR = '/tmp/waotp-test-' + Date.now();
const { normalizePhone, generateOtp, renderTemplate, saveOtp, verifyOtp, cooldownLeft } = await import('../src/otp.js');
const { db, id, now } = await import('../src/db.js');

test('normalizePhone adds India code', () => assert.equal(normalizePhone('98765 43210'), '919876543210'));
test('generateOtp length', () => { assert.equal(generateOtp(6).length, 6); assert.equal(generateOtp(4).length, 4); });
test('renderTemplate', () => assert.match(renderTemplate('OTP {otp} for {app}', { otp: '123456', appName: 'Demo' }), /\*123456\*.*Demo/));
test('save + verify + wrong attempts + cooldown', () => {
  const appId = id();
  db.prepare('INSERT INTO apps(id,name,slug,created_at) VALUES(?,?,?,?)').run(appId, 'Demo', 'demo-' + appId.slice(0, 8), now());
  saveOtp(appId, '919999999999', '123456', 'whatsapp');
  assert.ok(cooldownLeft(appId, '919999999999') > 0);
  assert.equal(verifyOtp(appId, '919999999999', '000000').ok, false);
  assert.equal(verifyOtp(appId, '919999999999', '123456').ok, true);
  assert.equal(verifyOtp(appId, '919999999999', '123456').ok, false); // one-time use
});
