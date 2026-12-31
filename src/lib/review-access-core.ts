import { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const secret = () => process.env.SESSION_SECRET || '';

export function reviewToken(requestId: string) {
  if (!secret()) throw new Error('SESSION_SECRET is required.');
  return createHmac('sha256', secret()).update(`clientproof:review:${requestId}`).digest('base64url');
}

export function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function newAccessCode() {
  if (!secret()) throw new Error('SESSION_SECRET is required.');
  const code = randomInt(0, 100_000_000).toString().padStart(8, '0');
  const salt = randomBytes(24).toString('hex');
  const digest = scryptSync(`${code}:${secret()}`, salt, 32).toString('hex');
  return { code, hash: `scrypt:${salt}:${digest}` };
}

export function codeMatches(code: string, storedHash: string | null) {
  if (!/^\d{8}$/.test(code) || !secret() || !storedHash) return false;
  const [kind, salt, stored] = storedHash.split(':');
  if (kind !== 'scrypt' || !/^[a-f0-9]{48}$/.test(salt || '') || !/^[a-f0-9]{64}$/.test(stored || '')) return false;
  const offered = scryptSync(`${code}:${secret()}`, salt, 32);
  return timingSafeEqual(offered, Buffer.from(stored, 'hex'));
}

function signature(payload: string) {
  return createHmac('sha256', secret()).update(payload).digest('hex');
}

export function signedReviewSession(requestId: string, version: number, until: number) {
  if (!secret()) throw new Error('SESSION_SECRET is required.');
  const payload = `${requestId}.${version}.${until}`;
  return `${payload}.${signature(payload)}`;
}

export function reviewSessionMatches(value: string, requestId: string, version: number, now = Date.now()) {
  if (!secret()) return false;
  const pieces = value.split('.');
  if (pieces.length !== 4) return false;
  const [savedId, savedVersion, deadline, mac] = pieces;
  if (savedId !== requestId || savedVersion !== String(version) || !/^\d+$/.test(deadline) || Number(deadline) <= now) return false;
  const expected = Buffer.from(signature(`${savedId}.${savedVersion}.${deadline}`), 'hex');
  const supplied = Buffer.from(mac, 'hex');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
