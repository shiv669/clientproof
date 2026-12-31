'use server';
import { createHash, randomBytes } from 'node:crypto';
import { redirect } from 'next/navigation';
import { db, workspaceId } from '@/lib/db';
import { clearOwnerSession, ownerOk, setOwnerSession } from '@/lib/auth';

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
  else { const { data } = await db.from('approval_requests').insert({ ...values, workspace_id: workspaceId, status: 'draft' }).select('id').single(); if (data?.id) { await db.from('approval_events').insert({ request_id:data.id, workspace_id:workspaceId, event_type:'created' }); redirect(`/dashboard/${data.id}`); } }
  redirect(`/dashboard/${id}`);
}
export async function publishRequest(form: FormData) {
  if (!(await ownerOk()) || !db) return;
  const id = String(form.get('id') || ''); const { data: request } = await db.from('approval_requests').select('*').eq('id', id).eq('workspace_id', workspaceId).single();
  if (!request || !request.client_name || !request.project_name || !request.title || !request.deliverables?.length) redirect(`/dashboard/${id}?error=empty`);
  const token = randomBytes(32).toString('base64url');
  const { data, error } = await db.rpc('clientproof_publish_request', { p_request_id:id, p_workspace_id:workspaceId, p_token_hash:createHash('sha256').update(token).digest('hex') });
  if (error || !data) redirect(`/dashboard/${id}?error=publish`);
  redirect(`/dashboard/${id}?published=${encodeURIComponent(token)}`);
}
export async function decide(form: FormData) {
  if (!db) redirect('/'); const token=String(form.get('token')||''); const revision=String(form.get('revision')||''); const kind=String(form.get('decision')||''); const comment=String(form.get('comment')||'').trim();
  if (!token || !revision || !['approved','changes_requested'].includes(kind) || (kind==='changes_requested'&&!comment)) redirect('/review/invalid');
  const hash=createHash('sha256').update(token).digest('hex'); const { data: rev }=await db.from('approval_revisions').select('id,request_id,workspace_id,revision_number').eq('id',revision).eq('review_token_hash',hash).single();
  if (!rev) redirect('/review/invalid'); const { data: req }=await db.from('approval_requests').select('id,current_revision_id').eq('id',rev.request_id).eq('current_revision_id',revision).single();
  if (!req) redirect('/review/invalid');
  const { error }=await db.rpc('clientproof_decide', { p_request_id:req.id, p_revision_id:revision, p_decision:kind, p_comment:comment||null });
  if(error) redirect(`/review/${token}?done=already_recorded`);
  redirect(`/review/${token}?done=${kind}`);
}
