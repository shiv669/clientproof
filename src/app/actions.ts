'use server';
import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db, workspaceId } from '@/lib/db';
import { clearOwnerSession, ownerOk, setOwnerSession } from '@/lib/auth';
import { codeMatches, newAccessCode, reviewSessionOk, reviewToken, setReviewSession, tokenHash } from '@/lib/review-access';

export type ReviewActionState = { code?: string; link?: string; expiresAt?: string; versionNumber?: number; message?: string; error?: string };

export async function login(form: FormData) {
  if (!process.env.APP_PASSWORD || !process.env.SESSION_SECRET || String(form.get('password') || '') !== process.env.APP_PASSWORD) redirect('/dashboard?error=login');
  await setOwnerSession(); redirect('/dashboard');
}
export async function logout() { await clearOwnerSession(); redirect('/dashboard'); }
function lines(value: FormDataEntryValue | null) { return String(value || '').split('\n').map(x => x.trim()).filter(Boolean); }
export async function saveDraft(form: FormData) {
  if (!(await ownerOk()) || !db) return;
  const id = String(form.get('id') || ''); const values = { client_name: String(form.get('client_name') || '').trim(), project_name: String(form.get('project_name') || '').trim(), title: String(form.get('title') || '').trim(), deliverable_description: String(form.get('deliverable_description') || '').trim(), deliverables: lines(form.get('deliverables')), price_amount: Number(form.get('price_amount') || 0), currency: String(form.get('currency') || 'INR'), revision_rounds: Number(form.get('revision_rounds') || 0), due_date: String(form.get('due_date') || '') || null, exclusions: lines(form.get('exclusions')), notes: String(form.get('notes') || '').trim() };
  if (id) await db.from('approval_requests').update(values).eq('id', id).eq('workspace_id', workspaceId);
  else { const { data } = await db.from('approval_requests').insert({ ...values, workspace_id: workspaceId, status: 'draft' }).select('id').single(); if (data?.id) redirect(`/dashboard/${data.id}`); }
  redirect(`/dashboard/${id}`);
}
export async function publishRequest(_previous: ReviewActionState, form: FormData): Promise<ReviewActionState> {
  if (!(await ownerOk()) || !db) return {error:'Owner session expired. Sign in again.'};
  const id = String(form.get('id') || '');
  const { data: request } = await db.from('approval_requests').select('client_name,project_name,title,deliverables,current_revision,review_code_hash').eq('id', id).eq('workspace_id', workspaceId).single();
  if (!request || !request.client_name || !request.project_name || !request.title || !request.deliverables?.length) return {error:'Add a client, project, title and at least one deliverable before publishing.'};
  if (request.current_revision > 0 && !request.review_code_hash) return {error:'Issue an access code for this existing request before publishing again.'};
  const firstPublication = request.current_revision === 0;
  const credential = firstPublication ? newAccessCode() : null;
  const token = reviewToken(id);
  const revisionHash = firstPublication ? tokenHash(token) : tokenHash(randomBytes(32).toString('base64url'));
  const { data, error } = await db.rpc('clientproof_publish_request_v2', { p_request_id:id, p_workspace_id:workspaceId, p_token_hash:revisionHash, p_code_hash:credential?.hash || null });
  if (error || !data) return {error:'Could not publish this version. Check that the review access migration is applied.'};
  revalidatePath(`/dashboard/${id}`);
  return {code:credential?.code,link:`${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/review/${token}`,expiresAt:data.expires_at,versionNumber:data.revision_number,message:`Version ${data.revision_number} is published.`};
}
export async function replaceAccessCode(_previous: ReviewActionState, form: FormData): Promise<ReviewActionState> {
  if (!(await ownerOk()) || !db) return {error:'Owner session expired. Sign in again.'};
  const id = String(form.get('id') || '');
  const credential = newAccessCode();
  const token = reviewToken(id);
  const { data, error } = await db.rpc('clientproof_replace_access_code', { p_request_id:id, p_workspace_id:workspaceId, p_code_hash:credential.hash, p_token_hash:tokenHash(token) });
  if (error || !data) return {error:'Could not replace the access code.'};
  revalidatePath(`/dashboard/${id}`);
  return {code:credential.code,link:`${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/review/${token}`,expiresAt:data,message:'New access code issued. Earlier verification sessions are invalid.'};
}
export async function revokeReviewLink(_previous: ReviewActionState, form: FormData): Promise<ReviewActionState> {
  if (!(await ownerOk()) || !db) return {error:'Owner session expired. Sign in again.'};
  const id = String(form.get('id') || '');
  const { error } = await db.rpc('clientproof_revoke_review_link', { p_request_id:id, p_workspace_id:workspaceId });
  if (error) return {error:'Could not revoke this review link.'};
  revalidatePath(`/dashboard/${id}`);
  return {message:'Client link revoked. Existing client sessions can no longer access this review.'};
}
export async function manageReviewAccess(previous: ReviewActionState, form: FormData): Promise<ReviewActionState> {
  const intent = String(form.get('intent') || '');
  if (intent === 'publish') return publishRequest(previous, form);
  if (intent === 'replace') return replaceAccessCode(previous, form);
  if (intent === 'revoke') return revokeReviewLink(previous, form);
  return {error:'Unknown review action.'};
}
export async function verifyReviewCode(form: FormData) {
  if (!db) redirect('/review/invalid');
  const token = String(form.get('token') || '');
  const code = String(form.get('code') || '');
  const { data: request } = await db.from('approval_requests').select('id,workspace_id,review_code_hash,review_expires_at,review_revoked_at,review_access_version,current_revision_id').or(`review_token_hash.eq.${tokenHash(token)},review_secondary_token_hash.eq.${tokenHash(token)}`).single();
  if (!request || !request.current_revision_id || !request.review_code_hash || request.review_revoked_at || !request.review_expires_at || new Date(request.review_expires_at).getTime() <= Date.now()) redirect('/review/invalid');
  const recent = new Date(Date.now()-15*60*1000).toISOString();
  const attempts = await db.from('review_access_attempts').select('id',{count:'exact',head:true}).eq('request_id',request.id).eq('workspace_id',request.workspace_id).eq('succeeded',false).gte('created_at',recent);
  if (attempts.error || (attempts.count || 0)>=5) redirect(`/review/${token}?error=locked`);
  const correct = codeMatches(code, request.review_code_hash);
  const { data: allowed, error } = await db.rpc('clientproof_record_code_attempt', { p_request_id:request.id, p_workspace_id:request.workspace_id, p_succeeded:correct });
  if (error || !allowed) redirect(`/review/${token}?error=locked`);
  if (!correct) redirect(`/review/${token}?error=invalid`);
  await setReviewSession(request.id, request.review_access_version, request.review_expires_at);
  redirect(`/review/${token}`);
}
export async function decide(form: FormData) {
  if (!db) redirect('/'); const token=String(form.get('token')||''); const revision=String(form.get('revision')||''); const kind=String(form.get('decision')||''); const comment=String(form.get('comment')||'').trim();
  if (!token || !revision || !['approved','changes_requested'].includes(kind) || (kind==='changes_requested'&&!comment) || comment.length>5000) redirect('/review/invalid');
  const { data: req }=await db.from('approval_requests').select('id,current_revision_id,review_code_hash,review_expires_at,review_revoked_at,review_access_version').or(`review_token_hash.eq.${tokenHash(token)},review_secondary_token_hash.eq.${tokenHash(token)}`).eq('current_revision_id',revision).single();
  if (!req || !req.review_code_hash || req.review_revoked_at || !req.review_expires_at || new Date(req.review_expires_at).getTime()<=Date.now() || !(await reviewSessionOk(req.id,req.review_access_version))) redirect('/review/invalid');
  const { error }=await db.rpc('clientproof_decide_v2', { p_request_id:req.id, p_revision_id:revision, p_decision:kind, p_comment:comment||null });
  if(error) redirect(`/review/${token}?done=already_recorded`);
  redirect(`/review/${token}?done=${kind}`);
}
