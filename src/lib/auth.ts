import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

const cookieName = 'cp_session';
function signature(value: string) { return createHmac('sha256', process.env.SESSION_SECRET || 'missing-secret').update(value).digest('hex'); }
export async function ownerOk() {
  if (!process.env.SESSION_SECRET) return false;
  const jar = await cookies(); const value = jar.get(cookieName)?.value || ''; const [stamp, mac] = value.split('.');
  if (!stamp || !mac || Date.now() - Number(stamp) > 1000 * 60 * 60 * 24 * 7) return false;
  const expected = Buffer.from(signature(stamp)); const provided = Buffer.from(mac);
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
export async function setOwnerSession() {
  if (!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is required.');
  const stamp = String(Date.now()); (await cookies()).set(cookieName, `${stamp}.${signature(stamp)}`, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 7 });
}
export async function clearOwnerSession() { (await cookies()).delete(cookieName); }
