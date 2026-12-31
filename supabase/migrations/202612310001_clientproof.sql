create extension if not exists pgcrypto;

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'ClientProof Workspace',
  created_at timestamptz not null default now()
);

create table if not exists public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_name text not null default '', project_name text not null default '', title text not null default '',
  deliverable_description text not null default '', deliverables jsonb not null default '[]'::jsonb,
  price_amount numeric(12,2) not null default 0 check (price_amount >= 0), currency char(3) not null default 'INR',
  revision_rounds integer not null default 0 check (revision_rounds >= 0), due_date date,
  exclusions jsonb not null default '[]'::jsonb, notes text not null default '',
  status text not null default 'draft' check (status in ('draft','pending','approved','changes_requested')),
  current_revision integer not null default 0, current_revision_id uuid, review_token_hash text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.approval_revisions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.approval_requests(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  revision_number integer not null check(revision_number > 0), snapshot jsonb not null,
  review_token_hash text not null unique,
  created_at timestamptz not null default now(), unique(request_id, revision_number)
);
create unique index if not exists approval_requests_id_workspace_idx on public.approval_requests(id,workspace_id);
create unique index if not exists approval_revisions_id_request_workspace_idx on public.approval_revisions(id,request_id,workspace_id);
alter table public.approval_revisions drop constraint if exists approval_revisions_request_workspace_fk;
alter table public.approval_revisions add constraint approval_revisions_request_workspace_fk foreign key(request_id,workspace_id) references public.approval_requests(id,workspace_id) on delete cascade;
alter table public.approval_requests drop constraint if exists approval_requests_current_revision_fk;
alter table public.approval_requests add constraint approval_requests_current_revision_fk foreign key(current_revision_id,id,workspace_id) references public.approval_revisions(id,request_id,workspace_id) deferrable initially deferred;

create table if not exists public.approval_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.approval_requests(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  revision_id uuid references public.approval_revisions(id),
  event_type text not null check(event_type in ('created','published','approved','changes_requested')),
  comment text, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check(event_type <> 'changes_requested' or length(trim(coalesce(comment,''))) > 0)
);
alter table public.approval_events drop constraint if exists approval_events_request_workspace_fk;
alter table public.approval_events add constraint approval_events_request_workspace_fk foreign key(request_id,workspace_id) references public.approval_requests(id,workspace_id) on delete cascade;
alter table public.approval_events drop constraint if exists approval_events_revision_owner_fk;
alter table public.approval_events add constraint approval_events_revision_owner_fk foreign key(revision_id,request_id,workspace_id) references public.approval_revisions(id,request_id,workspace_id);

create index if not exists approval_requests_workspace_updated_idx on public.approval_requests(workspace_id, updated_at desc);
create index if not exists approval_revisions_request_idx on public.approval_revisions(request_id, revision_number);
create index if not exists approval_events_request_idx on public.approval_events(request_id, created_at);
create unique index if not exists approval_events_one_decision_per_revision on public.approval_events(revision_id) where event_type in ('approved','changes_requested');

create or replace function public.clientproof_touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists approval_requests_touch on public.approval_requests;
create trigger approval_requests_touch before update on public.approval_requests for each row execute function public.clientproof_touch_updated_at();
create or replace function public.clientproof_record_creation() returns trigger language plpgsql as $$
begin insert into public.approval_events(request_id,workspace_id,event_type) values(new.id,new.workspace_id,'created'); return new; end $$;
drop trigger if exists approval_requests_record_creation on public.approval_requests;
create trigger approval_requests_record_creation after insert on public.approval_requests for each row execute function public.clientproof_record_creation();

create or replace function public.clientproof_immutable_revision() returns trigger language plpgsql as $$
begin raise exception 'Published approval revisions are immutable'; end $$;
drop trigger if exists approval_revisions_immutable_update on public.approval_revisions;
create trigger approval_revisions_immutable_update before update or delete on public.approval_revisions for each row execute function public.clientproof_immutable_revision();
create or replace function public.clientproof_immutable_event() returns trigger language plpgsql as $$
begin raise exception 'Approval events are append-only'; end $$;
drop trigger if exists approval_events_immutable_update on public.approval_events;
create trigger approval_events_immutable_update before update or delete on public.approval_events for each row execute function public.clientproof_immutable_event();

create or replace function public.clientproof_publish_request(p_request_id uuid, p_workspace_id uuid, p_token_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare req public.approval_requests%rowtype; rev_id uuid; rev_no integer; snap jsonb;
begin
  select * into req from public.approval_requests where id=p_request_id and workspace_id=p_workspace_id for update;
  if not found then raise exception 'Request not found'; end if;
  if trim(req.client_name)='' or trim(req.project_name)='' or trim(req.title)='' or jsonb_array_length(req.deliverables)=0 then raise exception 'Request is incomplete'; end if;
  rev_no := req.current_revision + 1;
  snap := jsonb_build_object('client_name',req.client_name,'project_name',req.project_name,'title',req.title,'deliverable_description',req.deliverable_description,'deliverables',req.deliverables,'price_amount',req.price_amount,'currency',req.currency,'revision_rounds',req.revision_rounds,'due_date',req.due_date,'exclusions',req.exclusions,'notes',req.notes);
  insert into public.approval_revisions(request_id,workspace_id,revision_number,snapshot,review_token_hash) values(p_request_id,p_workspace_id,rev_no,snap,p_token_hash) returning id into rev_id;
  update public.approval_requests set status='pending',current_revision=rev_no,current_revision_id=rev_id,review_token_hash=p_token_hash where id=p_request_id and workspace_id=p_workspace_id;
  insert into public.approval_events(request_id,workspace_id,revision_id,event_type,metadata) values(p_request_id,p_workspace_id,rev_id,'published',jsonb_build_object('revision',rev_no));
  return jsonb_build_object('revision_id',rev_id,'revision_number',rev_no);
end $$;

create or replace function public.clientproof_decide(p_request_id uuid, p_revision_id uuid, p_decision text, p_comment text default null)
returns void language plpgsql security definer set search_path = public as $$
declare req public.approval_requests%rowtype;
begin
  if p_decision not in ('approved','changes_requested') then raise exception 'Invalid decision'; end if;
  if p_decision='changes_requested' and length(trim(coalesce(p_comment,'')))=0 then raise exception 'A change comment is required'; end if;
  select * into req from public.approval_requests where id=p_request_id for update;
  if not found or req.current_revision_id <> p_revision_id or req.status not in ('pending','changes_requested') then raise exception 'This revision is no longer open for a decision'; end if;
  if exists(select 1 from public.approval_events where revision_id=p_revision_id and event_type in ('approved','changes_requested')) then raise exception 'A decision is already recorded for this revision'; end if;
  insert into public.approval_events(request_id,workspace_id,revision_id,event_type,comment) values(p_request_id,req.workspace_id,p_revision_id,p_decision,nullif(trim(p_comment),''));
  update public.approval_requests set status=p_decision where id=p_request_id and current_revision_id=p_revision_id;
end $$;

alter table public.workspaces enable row level security;
alter table public.approval_requests enable row level security;
alter table public.approval_revisions enable row level security;
alter table public.approval_events enable row level security;
revoke all on public.workspaces, public.approval_requests, public.approval_revisions, public.approval_events from anon, authenticated;
grant all on public.workspaces, public.approval_requests, public.approval_revisions, public.approval_events to service_role;
revoke all on function public.clientproof_publish_request(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.clientproof_decide(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.clientproof_publish_request(uuid,uuid,text) to service_role;
grant execute on function public.clientproof_decide(uuid,uuid,text,text) to service_role;

-- Bootstrap only the empty pilot workspace. Save the resulting id as WORKSPACE_ID.
insert into public.workspaces(name) select 'ClientProof Workspace'
where not exists (select 1 from public.workspaces);
