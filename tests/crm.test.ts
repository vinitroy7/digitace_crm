import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decryptSecret,
  encryptSecret,
  generateApiKey,
  normalizeEmail,
  normalizePhone,
  sha256,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../src/lib/crypto.ts';
import { amountToInrWords } from '../src/lib/inrWords.ts';

test('Phone normalization deduplicates Indian +91, 0-prefix, and formatted numbers', () => {
  assert.equal(normalizePhone('+91 98201-12233'), '9820112233');
  assert.equal(normalizePhone('09820112233'), '9820112233');
  assert.equal(normalizePhone('9820112233'), '9820112233');
});

test('Email normalization trims and lowercases', () => {
  assert.equal(normalizeEmail('  Sales@DigitaceTechSolutions.com '), 'sales@digitacetechsolutions.com');
});

test('AES-256-GCM encryption & decryption roundtrip for integration tokens', () => {
  const secret = 'EAAGm0PX4ZCpsBA_sample_meta_token';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(decryptSecret(encrypted), secret);
});

test('API Key generation yields prefix and deterministic SHA-256 hash', () => {
  const { rawKey, prefix, hash } = generateApiKey();
  assert.ok(rawKey.startsWith('dt_live_'));
  assert.equal(rawKey.slice(0, 14), prefix);
  assert.equal(sha256(rawKey), hash);
});

test('JWT Access and Refresh token signing and verification', () => {
  const access = signAccessToken({ sub: 42, email: 'rep@digitacetechsolutions.com', roleSlug: 'sales_executive' });
  const decodedAccess = verifyAccessToken(access);
  assert.equal(decodedAccess.sub, 42);
  assert.equal(decodedAccess.roleSlug, 'sales_executive');

  const refresh = signRefreshToken({ sub: 42, sessionId: 9 });
  const decodedRefresh = verifyRefreshToken(refresh);
  assert.equal(decodedRefresh.sub, 42);
  assert.equal(decodedRefresh.sessionId, 9);
});

test('Indian Rupee amountToInrWords formats invoice totals accurately', () => {
  assert.equal(amountToInrWords(5310), 'INR Five Thousand, Three Hundred And Ten Rupees Only.');
  assert.equal(amountToInrWords(125400), 'INR One Lakh, Twenty Five Thousand, Four Hundred Rupees Only.');
  assert.equal(amountToInrWords(0), 'INR Zero Rupees Only.');
});
