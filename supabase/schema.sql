-- WorkFlow AI: PostgreSQL schema for Supabase (stage 2 shared backend).
-- Every table is owned by a user and protected by row-level security, so a
-- person can only ever read or change their own records.
-- Apply with: supabase db push   (or paste into the Supabase SQL editor)

create extension if not exists pgcrypto;

-- ---------- helpers ----------
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- user preferences ----------
create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  timezone text not null default 'Africa/Gaborone',
  work_start time not null default '08:00', work_end time not null default '17:00',
  lunch_start time default '13:00', lunch_minutes int not null default 60 check (lunch_minutes between 0 and 240),
  work_days int[] not null default '{1,2,3,4,5}',
  default_reminders text[] not null default '{1d,1h}',
  meeting_reminders text[] not null default '{1h,15m}',
  quiet_enabled boolean not null default true, quiet_start time default '21:00', quiet_end time default '07:00',
  briefing_enabled boolean not null default true, briefing_time time default '07:30',
  date_format text not null default 'DMY' check (date_format in ('DMY','MDY')),
  ai_provider text not null default 'rules' check (ai_provider in ('rules','openai')),
  updated_at timestamptz not null default now()
);

-- ---------- connected email accounts (tokens encrypted at rest) ----------
create table public.email_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gmail','outlook')),
  address text not null,
  status text not null default 'connected' check (status in ('connected','reauth','error','disabled')),
  sync_cursor text,          -- Gmail historyId or Graph deltaLink JSON
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (user_id, provider, address)
);

-- OAuth tokens live in a separate table that has RLS enabled and NO policies, so
-- only the backend (service role) can read it. Tokens are encrypted by the backend
-- with a key held in Supabase Vault before they are stored.
create table public.email_account_secrets (
  account_id uuid primary key references public.email_accounts(id) on delete cascade,
  token_ciphertext bytea not null,
  key_version int not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.email_account_secrets enable row level security;
revoke all on public.email_account_secrets from anon, authenticated;

-- ---------- email threads and messages ----------
create table public.email_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.email_accounts(id) on delete cascade,
  provider_thread_id text not null,
  subject text,
  last_message_at timestamptz,
  unique (account_id, provider_thread_id)
);

create table public.email_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.email_accounts(id) on delete cascade,
  thread_id uuid references public.email_threads(id) on delete set null,
  provider_message_id text not null,
  fingerprint text not null,
  from_address text, to_addresses text[], cc_addresses text[],
  subject text, body_text text, snippet text,
  attachments jsonb not null default '[]',
  received_at timestamptz not null,
  analysis jsonb,                    -- category, deadline, actions, review notes
  category text,
  action_required boolean not null default false,
  needs_review boolean not null default false,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (account_id, provider_message_id)  -- duplicate protection
);
create index on public.email_messages (user_id, received_at desc);
create index on public.email_messages (user_id, fingerprint);
create index on public.email_messages (user_id, category) where action_required;

-- ---------- projects ----------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  keywords text[] not null default '{}',
  description text, color text,
  archived boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (user_id, name)
);

-- ---------- AI proposals (need approval) ----------
create table public.ai_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_message_id uuid references public.email_messages(id) on delete set null,
  kind text not null default 'task' check (kind in ('task','meeting')),
  title text not null, description text, responsible text,
  project_name text, priority text not null default 'Medium' check (priority in ('High','Medium','Low')),
  suggested_start date, suggested_due timestamptz, suggested_follow_up timestamptz,
  estimate_minutes int check (estimate_minutes between 5 and 6000),
  deliverable text, dependencies text[] not null default '{}',
  review_notes text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  edits jsonb, reject_reason text,
  decided_at timestamptz, created_at timestamptz not null default now()
);
create index on public.ai_proposals (user_id, status, created_at desc);

-- ---------- activities / tasks ----------
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  proposal_id uuid references public.ai_proposals(id) on delete set null,
  source_message_id uuid references public.email_messages(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  kind text not null default 'task' check (kind in ('task','meeting')),
  title text not null, description text, responsible text default 'Me',
  priority text not null default 'Medium' check (priority in ('High','Medium','Low')),
  status text not null default 'todo' check (status in ('todo','in_progress','done','cancelled')),
  start_at timestamptz, due_at timestamptz, scheduled_start timestamptz,
  estimate_minutes int not null default 45, deliverable text, follow_up_at timestamptz,
  recurrence text not null default 'none' check (recurrence in ('none','daily','weekly','monthly')),
  reminder_offsets text[],
  completed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index on public.activities (user_id, status, due_at);
create index on public.activities (user_id, project_id);

create table public.activity_dependencies (
  activity_id uuid not null references public.activities(id) on delete cascade,
  depends_on_id uuid not null references public.activities(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (activity_id, depends_on_id),
  check (activity_id <> depends_on_id)
);

-- ---------- meetings (from calendar or emails) ----------
create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_id uuid references public.activities(id) on delete cascade,
  title text not null, location text,
  start_at timestamptz not null, end_at timestamptz not null check (end_at > start_at),
  source text not null default 'email'
);
create index on public.meetings (user_id, start_at);

-- ---------- plans (proposed vs approved schedules) ----------
create table public.work_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  range text not null check (range in ('day','week','month')),
  starts_on date not null,
  status text not null default 'proposed' check (status in ('proposed','approved','discarded')),
  conflicts jsonb not null default '[]', unscheduled jsonb not null default '[]',
  created_at timestamptz not null default now(), approved_at timestamptz
);
create table public.plan_items (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.work_plans(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_id uuid references public.activities(id) on delete cascade,
  kind text not null check (kind in ('work','meeting')),
  start_at timestamptz not null, end_at timestamptz not null check (end_at > start_at)
);
create index on public.plan_items (plan_id, start_at);

-- ---------- follow-ups ----------
create table public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid references public.email_threads(id) on delete set null,
  message_id uuid references public.email_messages(id) on delete set null,
  type text not null check (type in ('reply','awaiting','approval')),
  status text not null default 'open' check (status in ('open','done','dismissed')),
  subject text, counterpart text, note text,
  due_at timestamptz, resolved_at timestamptz, resolution text,
  created_at timestamptz not null default now()
);
create index on public.follow_ups (user_id, status, due_at);

-- ---------- reminders & notifications ----------
create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  ref_type text not null check (ref_type in ('activity','follow_up','briefing')),
  ref_id uuid,
  fire_at timestamptz not null,
  title text not null, body text,
  channels text[] not null default '{push,in_app}',
  status text not null default 'scheduled' check (status in ('scheduled','sent','cancelled','failed')),
  sent_at timestamptz, attempts int not null default 0,
  unique (user_id, ref_type, ref_id, fire_at)
);
create index reminders_due_idx on public.reminders (fire_at) where status = 'scheduled';

create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('android','ios','web')),
  token text not null, created_at timestamptz not null default now(),
  unique (user_id, token)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null, body text, read boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

-- ---------- audit log (append-only) ----------
create table public.activity_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null, entity text not null, entity_id text, detail text,
  created_at timestamptz not null default now()
);
create index on public.activity_logs (user_id, created_at desc);

-- ---------- triggers ----------
create trigger t_prefs before update on public.user_preferences for each row execute function public.touch_updated_at();
create trigger t_projects before update on public.projects for each row execute function public.touch_updated_at();
create trigger t_activities before update on public.activities for each row execute function public.touch_updated_at();

-- ---------- row-level security ----------
do $$
declare t text;
begin
  foreach t in array array['user_preferences','email_accounts','email_threads','email_messages','projects','ai_proposals',
    'activities','activity_dependencies','meetings','work_plans','plan_items','follow_ups','reminders','push_devices','notifications','activity_logs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if t = 'activity_logs' then
      -- audit log: users can read and append their own entries, never edit or delete them
      execute format('create policy own_select on public.%I for select using (user_id = auth.uid())', t);
      execute format('create policy own_insert on public.%I for insert with check (user_id = auth.uid())', t);
    else
      execute format('create policy own_rows on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    end if;
  end loop;
end $$;

-- Approving a proposal is one transaction: create the activity, mark the proposal, write the audit entry.
create or replace function public.approve_proposal(p_id uuid, p_edits jsonb default '{}'::jsonb)
returns uuid language plpgsql security invoker as $$
declare p public.ai_proposals; new_id uuid;
begin
  select * into p from public.ai_proposals where id = p_id and user_id = auth.uid() and status = 'pending' for update;
  if not found then raise exception 'Proposal not found or not pending'; end if;
  insert into public.activities (user_id, proposal_id, source_message_id, kind, title, description, responsible, priority, start_at, due_at, estimate_minutes, deliverable, follow_up_at)
  values (auth.uid(), p.id, p.source_message_id, coalesce(p_edits->>'kind', p.kind), coalesce(p_edits->>'title', p.title),
          coalesce(p_edits->>'description', p.description), coalesce(p_edits->>'responsible', p.responsible), coalesce(p_edits->>'priority', p.priority),
          p.suggested_start, coalesce((p_edits->>'due')::timestamptz, p.suggested_due), coalesce((p_edits->>'estimateMin')::int, p.estimate_minutes, 45),
          coalesce(p_edits->>'deliverable', p.deliverable), coalesce((p_edits->>'followUp')::timestamptz, p.suggested_follow_up))
  returning id into new_id;
  update public.ai_proposals set status = 'approved', decided_at = now(), edits = nullif(p_edits, '{}'::jsonb) where id = p.id;
  insert into public.activity_logs (user_id, action, entity, entity_id, detail)
  values (auth.uid(), case when p_edits = '{}'::jsonb then 'proposal.approved' else 'proposal.edited_approved' end, 'proposal', p.id::text, p.title);
  return new_id;
end $$;
