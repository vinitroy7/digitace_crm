import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const FALLBACK_DEV_JWT = 'digitace-crm-dev-jwt-secret-change-in-production-2026';
const FALLBACK_DEV_REFRESH = 'digitace-crm-dev-refresh-secret-change-in-production-2026';

export function getJwtSecret(): string {
  return process.env.JWT_SECRET || FALLBACK_DEV_JWT;
}

export function getRefreshSecret(): string {
  return process.env.JWT_REFRESH_SECRET || FALLBACK_DEV_REFRESH;
}

function getEncryptionKeyBuffer(): Buffer {
  const raw = process.env.ENCRYPTION_KEY || 'digitace-crm-default-32byte-key!';
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptSecret(plainText: string): string {
  if (!plainText) return '';
  const iv = crypto.randomBytes(12);
  const key = getEncryptionKeyBuffer();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(cipherText: string | null | undefined): string {
  if (!cipherText) return '';
  const parts = cipherText.split(':');
  if (parts.length !== 3) return '';
  const [ivHex, tagHex, dataHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const data = Buffer.from(dataHex, 'hex');
  const key = getEncryptionKeyBuffer();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateApiKey(): { rawKey: string; prefix: string; hash: string } {
  const randomPart = crypto.randomBytes(24).toString('hex');
  const rawKey = `dt_live_${randomPart}`;
  const prefix = rawKey.slice(0, 14);
  const hash = sha256(rawKey);
  return { rawKey, prefix, hash };
}

export function normalizePhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) {
    return digits.slice(-10);
  }
  if (digits.length > 10 && digits.startsWith('0')) {
    return digits.replace(/^0+/, '');
  }
  return digits;
}

export function normalizeEmail(email: string | null | undefined): string {
  if (!email) return '';
  return email.trim().toLowerCase();
}

export interface JwtAccessPayload {
  sub: number;
  email: string;
  roleSlug: string;
  type: 'access';
}

export interface JwtRefreshPayload {
  sub: number;
  sessionId: number;
  type: 'refresh';
}

export function signAccessToken(payload: Omit<JwtAccessPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'access' }, getJwtSecret(), { expiresIn: '2h' });
}

export function signRefreshToken(payload: Omit<JwtRefreshPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'refresh' }, getRefreshSecret(), { expiresIn: '7d' });
}

export function verifyAccessToken(token: string): JwtAccessPayload {
  const decoded = jwt.verify(token, getJwtSecret()) as unknown as JwtAccessPayload;
  if (decoded.type !== 'access') {
    throw new Error('Invalid token type');
  }
  return decoded;
}

export function verifyRefreshToken(token: string): JwtRefreshPayload {
  const decoded = jwt.verify(token, getRefreshSecret()) as unknown as JwtRefreshPayload;
  if (decoded.type !== 'refresh') {
    throw new Error('Invalid refresh token type');
  }
  return decoded;
}

export function maskSecret(value: string | null | undefined): string {
  if (!value) return '';
  if (value.length <= 8) return '••••••••';
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}
