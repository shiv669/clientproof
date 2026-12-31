'use client';

import { useActionState, useState } from 'react';
import { manageReviewAccess, type ReviewActionState } from '@/app/actions';

export default function ReviewControls({revision,hasCode,revoked,expiresAt,link}:{revision:number;hasCode:boolean;revoked:boolean;expiresAt:string|null;link:string|null}) {
  const [result, action, pending] = useActionState<ReviewActionState, FormData>(manageReviewAccess, {});
  const [copied, setCopied] = useState(false);
  const currentRevision = Math.max(revision, result.versionNumber || 0);
  const publishedNow = Boolean(result.versionNumber && revision < result.versionNumber);
  const accessEnabled = hasCode || Boolean(result.code);
  const accessRevoked = result.message?.startsWith('Client link revoked') ? true : result.code ? false : revoked;
  const expiration = result.expiresAt || expiresAt;
  const expired = Boolean(expiration && new Date(expiration).getTime() <= Date.now());
  const ready = accessEnabled && !accessRevoked && !expired;
  return <div className="aside-card review-control-card">
    <div className="aside-label">CLIENT REVIEW ACCESS</div>
    {currentRevision > 0 && <p className="review-access-state">{!accessEnabled?'Access code required for this existing request.':accessRevoked?'Client link revoked.':expired?'Client link expired.':`Link expires ${new Date(expiration!).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'})}.`}</p>}
    {ready && (result.link||link) && <p className="review-owner-link"><a href={result.link||link||'#'} target="_blank" rel="noreferrer">Open client review link</a></p>}
    {result.error && <p className="review-control-error" role="alert">{result.error}</p>}
    {result.message && <p className="review-control-success" role="status">{result.message}</p>}
    {result.code && <div className="review-code-reveal"><span>ONE-TIME ACCESS CODE</span><strong>{result.code}</strong><button type="button" className="button button-quiet" onClick={async()=>{try{await navigator.clipboard.writeText(result.code!);setCopied(true)}catch{setCopied(false)}}}>{copied?'Copied':'Copy code'}</button><p>Save this code now. It will not be shown again. Share it separately from the review link, for example by WhatsApp or phone.</p>{result.link&&<a href={result.link} target="_blank" rel="noreferrer">Open review link</a>}</div>}
    {currentRevision===0 && <button className="button button-dark publish-button" formAction={action} name="intent" value="publish" disabled={pending}>Publish for review</button>}
    {currentRevision>0 && ready && !publishedNow && <button className="button button-dark publish-button" formAction={action} name="intent" value="publish" disabled={pending}>Publish new version</button>}
    {currentRevision>0 && <button className="button button-quiet review-control-secondary" formAction={action} name="intent" value="replace" disabled={pending}>{accessEnabled?'Replace access code':'Issue access code'}</button>}
    {currentRevision>0 && accessEnabled && !accessRevoked && <button className="button button-quiet review-control-secondary" formAction={action} name="intent" value="revoke" disabled={pending}>Revoke Client Link</button>}
  </div>;
}
