import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = 'local-security-test-secret';
const {newAccessCode,codeMatches,reviewToken,tokenHash,signedReviewSession,reviewSessionMatches}=await import('../src/lib/review-access-core.ts');

test('access codes are eight digits and use distinct salted hashes',()=>{
  const first=newAccessCode();
  const second=newAccessCode();
  assert.match(first.code,/^\d{8}$/);
  assert.match(first.hash,/^scrypt:[a-f0-9]{48}:[a-f0-9]{64}$/);
  assert.notEqual(first.hash,second.hash);
  assert.equal(codeMatches(first.code,first.hash),true);
  assert.equal(codeMatches('not-code',first.hash),false);
  assert.equal(codeMatches(first.code,null),false);
  const wrong=first.code==='00000000'?'00000001':'00000000';
  assert.equal(codeMatches(wrong,first.hash),false);
});

test('review URLs are stable per request and unpredictable across requests',()=>{
  assert.equal(reviewToken('request-a'),reviewToken('request-a'));
  assert.notEqual(reviewToken('request-a'),reviewToken('request-b'));
  assert.match(tokenHash(reviewToken('request-a')),/^[a-f0-9]{64}$/);
});

test('verification sessions are request scoped, version scoped and expire',()=>{
  const expires=Date.now()+60_000;
  const session=signedReviewSession('request-a',2,expires);
  assert.equal(reviewSessionMatches(session,'request-a',2),true);
  assert.equal(reviewSessionMatches(session,'request-b',2),false);
  assert.equal(reviewSessionMatches(session,'request-a',3),false);
  assert.equal(reviewSessionMatches(session,'request-a',2,expires+1),false);
  const changed=session.at(-1)==='0'?'1':'0';
  assert.equal(reviewSessionMatches(`${session.slice(0,-1)}${changed}`,'request-a',2),false);
});
