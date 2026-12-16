import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ADMIN_COOKIE_NAME,
  createAdminSessionManager,
  extractAdminToken,
  getAdminAuthConfig,
  serializeAdminCookie,
  verifyAdminCredentials,
} from '../services/aws/adminAuth.js';

test('verifyAdminCredentials accepts configured yashsexy/rajsexy credentials and rejects others', () => {
  const cfg = getAdminAuthConfig({});
  assert.equal(cfg.username, 'yashsexy');
  assert.equal(verifyAdminCredentials('yashsexy', 'rajsexy', cfg), true);
  assert.equal(verifyAdminCredentials(' yashsexy ', 'rajsexy', cfg), true);
  assert.equal(verifyAdminCredentials('yashsexy', 'wrongpass', cfg), false);
  assert.equal(verifyAdminCredentials('otheradmin', 'rajsexy', cfg), false);
  assert.equal(verifyAdminCredentials('', '', cfg), false);
});

test('issueToken, cookie/header extraction, tampering rejection, and revocation work end-to-end', () => {
  const mgr = createAdminSessionManager({
    configProvider: () => getAdminAuthConfig({ ADMIN_SESSION_SECRET: 'unit-test-secret' }),
    ttlMs: 60_000,
  });

  const issued = mgr.issueToken('yashsexy');
  assert.ok(issued.token.includes('.'));
  assert.equal(issued.username, 'yashsexy');

  // Bearer header authentication
  const reqBearer = { headers: { authorization: `Bearer ${issued.token}` } };
  const s1 = mgr.authenticateRequest(reqBearer);
  assert.equal(s1?.ok, true);
  assert.equal(s1?.username, 'yashsexy');

  // Cookie authentication
  const cookieHeader = serializeAdminCookie(issued.token, { maxAgeSec: 3600, secure: true });
  assert.ok(cookieHeader.includes(`${ADMIN_COOKIE_NAME}=`));
  assert.ok(cookieHeader.includes('HttpOnly'));
  const reqCookie = { headers: { cookie: cookieHeader.split(';')[0] } };
  assert.equal(extractAdminToken(reqCookie), issued.token);
  assert.equal(mgr.authenticateRequest(reqCookie)?.username, 'yashsexy');

  // Tampered token rejected
  const tampered = `${issued.token.slice(0, -4)}xxxx`;
  assert.equal(mgr.verifyToken(tampered), null);

  // Revocation invalidates previously valid token
  mgr.revokeToken(issued.token);
  assert.equal(mgr.verifyToken(issued.token), null);
  assert.equal(mgr.authenticateRequest(reqBearer), null);
});

test('login rate limiter locks out excessive failures and resets when cleared', () => {
  const mgr = createAdminSessionManager({
    maxLoginAttempts: 3,
    windowMs: 30_000,
  });

  assert.equal(mgr.checkLoginRateLimit('1.2.3.4').allowed, true);
  mgr.recordFailedAttempt('1.2.3.4');
  mgr.recordFailedAttempt('1.2.3.4');
  mgr.recordFailedAttempt('1.2.3.4');
  const blocked = mgr.checkLoginRateLimit('1.2.3.4');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  mgr.clearFailedAttempts('1.2.3.4');
  assert.equal(mgr.checkLoginRateLimit('1.2.3.4').allowed, true);
});

test('client dist bundle and AdminDashboard contain no hardcoded admin credentials', () => {
  const srcText = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AdminDashboard.jsx'),
    'utf8'
  );
  assert.equal(srcText.includes('yashsexy'), false);
  assert.equal(srcText.includes('rajsexy'), false);

  const distAssetsDir = path.resolve(process.cwd(), 'dist/assets');
  if (fs.existsSync(distAssetsDir)) {
    for (const file of fs.readdirSync(distAssetsDir)) {
      if (!file.endsWith('.js')) continue;
      const content = fs.readFileSync(path.join(distAssetsDir, file), 'utf8');
      assert.equal(content.includes('yashsexy'), false, `${file} leaked username`);
      assert.equal(content.includes('rajsexy'), false, `${file} leaked password`);
    }
  }
});
