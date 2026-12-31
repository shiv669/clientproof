import { cookies } from 'next/headers';
import { reviewSessionMatches, signedReviewSession } from './review-access-core';

export { codeMatches, newAccessCode, reviewToken, tokenHash } from './review-access-core';

const cookieName = 'cp_review_session';

export async function setReviewSession(requestId: string, version: number, expiresAt: string) {
  const until = Math.min(Date.now() + 24 * 60 * 60 * 1000, new Date(expiresAt).getTime());
  (await cookies()).set(cookieName, signedReviewSession(requestId, version, until), {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
    path: '/review', maxAge: Math.max(0, Math.floor((until - Date.now()) / 1000))
  });
}

export async function reviewSessionOk(requestId: string, version: number) {
  const value = (await cookies()).get(cookieName)?.value || '';
  return reviewSessionMatches(value, requestId, version);
}
