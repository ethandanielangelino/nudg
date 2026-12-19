-- Nudg baseline schema.
--
-- Combines migration.sql and every add-on migration that used to be run by hand
-- (settings, professional events, event actions, reminder delivery, attendance,
-- time format, timezone auto, preferred name, no-reminder, end mode).
--
-- Safe to run on a new project AND on a database that already applied some or
-- all of the old files: every statement checks before it changes anything.

create extension if not exists "uuid-ossp";

-- ---------------------------------------------------------------- tables

create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  email text not null,
  full_name text,
  avatar_url text,
  timezone text default 'UTC',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.events (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  title text not null,
  description text,
  start_time timestamptz not null,
  end_time timestamptz not null,
  all_day boolean default false,
  color text default '#6366f1',
  location text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.reminder_channels (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  channel_type text not null check (channel_type in ('email', 'telegram', 'discord', 'whatsapp')),
  channel_config jsonb default '{}',
  is_active boolean default true,
  created_at timestamptz default now()
);

create table if not exists public.reminders (
  id uuid default uuid_generate_v4() primary key,
  event_id uuid references public.events(id) on delete cascade not null,
  user_id uuid references public.profiles(id) on delete cascade not null,
  channel_id uuid references public.reminder_channels(id) on delete cascade not null,
  remind_at timestamptz not null,
  status text default 'pending',
  created_at timestamptz default now()
);

create table if not exists public.chat_messages (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  metadata jsonb,
  created_at timestamptz default now()
);

create table if not exists public.conversation_memory (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null unique,
  summary text default '',
  key_facts jsonb default '[]',
  updated_at timestamptz default now()
);

-- ---------------------------------------------------------------- profile preferences

alter table public.profiles
  add column if not exists reminder_lead_minutes integer not null default 15,
  add column if not exists timezone_auto boolean not null default true,
  add column if not exists preferred_name text,
  add column if not exists time_format text not null default '12h';

alter table public.profiles drop constraint if exists profiles_reminder_lead_minutes_check;
alter table public.profiles add constraint profiles_reminder_lead_minutes_check
  check (reminder_lead_minutes in (5, 15, 30, 60, 1440));
alter table public.profiles drop constraint if exists profiles_time_format_check;
alter table public.profiles add constraint profiles_time_format_check
  check (time_format in ('12h', '24h'));

-- ---------------------------------------------------------------- event workflow

alter table public.events
  add column if not exists priority text not null default 'normal',
  add column if not exists category text not null default 'general',
  add column if not exists organization text,
  add column if not exists project text,
  add column if not exists reminder_lead_minutes integer,
  add column if not exists reminder_enabled boolean not null default true,
  add column if not exists status text not null default 'scheduled',
  add column if not exists end_mode text not null default 'fixed';

alter table public.events drop constraint if exists events_priority_check;
alter table public.events add constraint events_priority_check
  check (priority in ('low', 'normal', 'high', 'urgent'));
alter table public.events drop constraint if exists events_reminder_lead_minutes_check;
alter table public.events add constraint events_reminder_lead_minutes_check
  check (reminder_lead_minutes is null or reminder_lead_minutes between 0 and 10080);
alter table public.events drop constraint if exists events_status_check;
alter table public.events add constraint events_status_check
  check (status in ('scheduled', 'attended', 'attended_late', 'completed', 'cancelled'));
alter table public.events drop constraint if exists events_end_mode_check;
alter table public.events add constraint events_end_mode_check
  check (end_mode in ('fixed', 'finish', 'none'));

-- ---------------------------------------------------------------- reminder delivery

alter table public.reminders
  add column if not exists attempts integer not null default 0,
  add column if not exists last_error text,
  add column if not exists locked_at timestamptz,
  add column if not exists sent_at timestamptz,
  add column if not exists repeat_until_action boolean not null default false;

alter table public.reminders drop constraint if exists reminders_status_check;
alter table public.reminders add constraint reminders_status_check
  check (status in ('pending', 'processing', 'sent', 'failed', 'skipped'));

-- One channel row per user and type, and one reminder per event and channel.
-- Duplicates from older versions are collapsed first, keeping the oldest row.
with ranked as (
  select id, row_number() over (partition by user_id, channel_type order by created_at asc, id asc) as n
  from public.reminder_channels
)
delete from public.reminder_channels c using ranked r where c.id = r.id and r.n > 1;
create unique index if not exists reminder_channels_user_type_unique on public.reminder_channels(user_id, channel_type);

with ranked as (
  select id, row_number() over (partition by event_id, channel_id order by created_at asc, id asc) as n
  from public.reminders
)
delete from public.reminders x using ranked r where x.id = r.id and r.n > 1;
create unique index if not exists reminders_event_channel_unique on public.reminders(event_id, channel_id);

-- ---------------------------------------------------------------- indexes

create index if not exists idx_events_user_id on public.events(user_id);
create index if not exists idx_events_start_time on public.events(start_time);
create index if not exists idx_reminders_remind_at on public.reminders(remind_at);
create index if not exists idx_reminders_status on public.reminders(status);
create index if not exists idx_chat_messages_user_id on public.chat_messages(user_id);
create index if not exists idx_chat_messages_created_at on public.chat_messages(created_at);
create index if not exists events_user_priority_idx on public.events(user_id, priority);
create index if not exists events_user_category_idx on public.events(user_id, category);
create index if not exists events_user_status_start_idx on public.events(user_id, status, start_time);
create index if not exists reminders_due_pending_idx on public.reminders(remind_at) where status = 'pending';
create index if not exists reminders_repeat_due_idx on public.reminders(status, remind_at) where repeat_until_action = true;

-- ---------------------------------------------------------------- row level security

alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.reminder_channels enable row level security;
alter table public.reminders enable row level security;
alter table public.chat_messages enable row level security;
alter table public.conversation_memory enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile" on public.profiles for select using (auth.uid() = id);
drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles for update using (auth.uid() = id);
drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "Users can CRUD own events" on public.events;
create policy "Users can CRUD own events" on public.events for all using (auth.uid() = user_id);
drop policy if exists "Users can CRUD own channels" on public.reminder_channels;
create policy "Users can CRUD own channels" on public.reminder_channels for all using (auth.uid() = user_id);
drop policy if exists "Users can CRUD own reminders" on public.reminders;
create policy "Users can CRUD own reminders" on public.reminders for all using (auth.uid() = user_id);
drop policy if exists "Users can CRUD own messages" on public.chat_messages;
create policy "Users can CRUD own messages" on public.chat_messages for all using (auth.uid() = user_id);
drop policy if exists "Users can CRUD own memory" on public.conversation_memory;
create policy "Users can CRUD own memory" on public.conversation_memory for all using (auth.uid() = user_id);

-- ---------------------------------------------------------------- new-user profile

create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'avatar_url')
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
