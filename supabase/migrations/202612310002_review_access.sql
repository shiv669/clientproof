begin;
-- Existing published requests remain inaccessible until the owner issues a code.
alter table public.approval_requests
  add column if not exists review_code_hash text,
  add column if not exists review_expires_at timestamptz,
  add column if not exists review_revoked_at timestamptz,
  add column if not exists review_secondary_token_hash text,
  add column if not exists review_access_version integer not null default 1;
create unique index if not exists approval_requests_review_token_unique
  on public.approval_requests(review_token_hash) where review_token_hash is not null;
create unique index if not exists approval_requests_review_secondary_token_unique
  on public.approval_requests(review_secondary_token_hash) where review_secondary_token_hash is not null;

create table if not exists public.review_access_attempts (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  workspace_id uuid not null,
  succeeded boolean not null,
  created_at timestamptz not null default now(),
  foreign key (request_id, workspace_id) references public.approval_requests(id, workspace_id) on delete cascade
);
create index if not exists review_access_attempts_recent_idx
  on public.review_access_attempts(request_id, created_at desc) where not succeeded;
alter table public.review_access_attempts enable row level security;
revoke all on public.review_access_attempts from anon, authenticated;
grant all on public.review_access_attempts to service_role;

-- Keep the v1 entry point for application instances still serving traffic.
create or replace function public.clientproof_publish_request_v2(p_request_id uuid, p_workspace_id uuid, p_token_hash text, p_code_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare req public.approval_requests%rowtype; rev_id uuid; rev_no integer; snap jsonb;
begin
  select * into req from public.approval_requests where id=p_request_id and workspace_id=p_workspace_id for update;
  if not found then raise exception 'Request not found'; end if;
  if trim(req.client_name)='' or trim(req.project_name)='' or trim(req.title)='' or jsonb_array_length(req.deliverables)=0 then raise exception 'Request is incomplete'; end if;
  if req.current_revision = 0 and (length(coalesce(p_code_hash,'')) < 40 or length(coalesce(p_token_hash,'')) <> 64) then raise exception 'Secure review access is required'; end if;
  if req.current_revision > 0 and req.review_code_hash is null then raise exception 'Issue an access code before publishing another revision'; end if;
  rev_no := req.current_revision + 1;
  snap := jsonb_build_object('client_name',req.client_name,'project_name',req.project_name,'title',req.title,'deliverable_description',req.deliverable_description,'deliverables',req.deliverables,'price_amount',req.price_amount,'currency',req.currency,'revision_rounds',req.revision_rounds,'due_date',req.due_date,'exclusions',req.exclusions,'notes',req.notes);
  insert into public.approval_revisions(request_id,workspace_id,revision_number,snapshot,review_token_hash) values(p_request_id,p_workspace_id,rev_no,snap,p_token_hash) returning id into rev_id;
  update public.approval_requests set status='pending',current_revision=rev_no,current_revision_id=rev_id,
    review_token_hash=case when req.current_revision=0 then p_token_hash else req.review_token_hash end,
    review_code_hash=case when req.current_revision=0 then p_code_hash else req.review_code_hash end,
    review_expires_at=case when req.current_revision=0 then now()+interval '30 days' else req.review_expires_at end
    where id=p_request_id and workspace_id=p_workspace_id;
  insert into public.approval_events(request_id,workspace_id,revision_id,event_type,metadata) values(p_request_id,p_workspace_id,rev_id,'published',jsonb_build_object('revision',rev_no));
  return jsonb_build_object('revision_id',rev_id,'revision_number',rev_no,'expires_at',(select review_expires_at from public.approval_requests where id=p_request_id));
end $$;

create or replace function public.clientproof_replace_access_code(p_request_id uuid, p_workspace_id uuid, p_code_hash text, p_token_hash text)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare expiry timestamptz;
begin
  if length(coalesce(p_code_hash,'')) < 40 or length(coalesce(p_token_hash,'')) <> 64 then raise exception 'Invalid review credentials'; end if;
  update public.approval_requests set review_code_hash=p_code_hash,
    review_secondary_token_hash=case when review_revoked_at is null and review_token_hash is distinct from p_token_hash then p_token_hash else null end,
    review_token_hash=case when review_revoked_at is not null or review_token_hash is null then p_token_hash else review_token_hash end,
    review_access_version=review_access_version+1, review_expires_at=now()+interval '30 days', review_revoked_at=null
    where id=p_request_id and workspace_id=p_workspace_id and current_revision_id is not null returning review_expires_at into expiry;
  if not found then raise exception 'Published request not found'; end if;
  delete from public.review_access_attempts where request_id=p_request_id and workspace_id=p_workspace_id;
  return expiry;
end $$;

create or replace function public.clientproof_revoke_review_link(p_request_id uuid, p_workspace_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.approval_requests set review_revoked_at=now(), review_access_version=review_access_version+1
    where id=p_request_id and workspace_id=p_workspace_id and current_revision_id is not null;
  if not found then raise exception 'Published request not found'; end if;
end $$;

create or replace function public.clientproof_record_code_attempt(p_request_id uuid, p_workspace_id uuid, p_succeeded boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare failed_count integer;
begin
  perform 1 from public.approval_requests where id=p_request_id and workspace_id=p_workspace_id for update;
  if not found then return false; end if;
  select count(*) into failed_count from public.review_access_attempts
    where request_id=p_request_id and not succeeded and created_at>now()-interval '15 minutes';
  if failed_count>=5 then return false; end if;
  insert into public.review_access_attempts(request_id,workspace_id,succeeded) values(p_request_id,p_workspace_id,p_succeeded);
  return true;
end $$;

create or replace function public.clientproof_decide_v2(p_request_id uuid, p_revision_id uuid, p_decision text, p_comment text default null)
returns void language plpgsql security definer set search_path = public as $$
declare req public.approval_requests%rowtype;
begin
  if p_decision not in ('approved','changes_requested') then raise exception 'Invalid decision'; end if;
  if p_decision='changes_requested' and length(trim(coalesce(p_comment,'')))=0 then raise exception 'A change comment is required'; end if;
  select * into req from public.approval_requests where id=p_request_id for update;
  if not found or req.current_revision_id<>p_revision_id or req.status<>'pending' then raise exception 'This revision is no longer open for a decision'; end if;
  if req.review_code_hash is null or req.review_revoked_at is not null or req.review_expires_at is null or req.review_expires_at<=now() then raise exception 'Review access is unavailable'; end if;
  if exists(select 1 from public.approval_events where revision_id=p_revision_id and event_type in ('approved','changes_requested')) then raise exception 'A decision is already recorded for this revision'; end if;
  insert into public.approval_events(request_id,workspace_id,revision_id,event_type,comment) values(p_request_id,req.workspace_id,p_revision_id,p_decision,nullif(trim(p_comment),''));
  update public.approval_requests set status=p_decision where id=p_request_id and current_revision_id=p_revision_id;
end $$;

revoke all on function public.clientproof_publish_request_v2(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.clientproof_decide_v2(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.clientproof_replace_access_code(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.clientproof_revoke_review_link(uuid,uuid) from public, anon, authenticated;
revoke all on function public.clientproof_record_code_attempt(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.clientproof_publish_request_v2(uuid,uuid,text,text) to service_role;
grant execute on function public.clientproof_decide_v2(uuid,uuid,text,text) to service_role;
grant execute on function public.clientproof_replace_access_code(uuid,uuid,text,text) to service_role;
grant execute on function public.clientproof_revoke_review_link(uuid,uuid) to service_role;
grant execute on function public.clientproof_record_code_attempt(uuid,uuid,boolean) to service_role;
commit;
