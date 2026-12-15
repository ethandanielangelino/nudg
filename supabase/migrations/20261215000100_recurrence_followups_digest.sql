-- Recurring events, follow-ups on every channel, daily digest, two-way
-- Telegram and condensed assistant memory. Safe to run more than once.

-- ---------------------------------------------------------------- recurring events
-- A series stores the rule; its occurrences are ordinary rows in events,
-- written about 90 days ahead and extended by the reminder worker.

create table if not exists public.event_series (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  rule jsonb not null,
  timezone text not null default 'UTC',
  first_start timestamptz not null,
  template jsonb not null,
  materialized_until timestamptz not null,
  active boolean not null default true,
  created_at timestamptz default now()
);

alter table public.event_series enable row level security;
drop policy if exists "Users can CRUD own series" on public.event_series;
create policy "Users can CRUD own series" on public.event_series for all using (auth.uid() = user_id);
create index if not exists event_series_extend_idx on public.event_series(materialized_until) where active = true;

alter table public.events
  add column if not exists series_id uuid references public.event_series(id) on delete set null,
  add column if not exists series_index integer;
-- Lets the worker re-run safely without duplicating an occurrence.
create unique index if not exists events_series_occurrence_unique on public.events(series_id, series_index);

-- ---------------------------------------------------------------- follow-ups

alter table public.reminders
  add column if not exists follow_up_count integer not null default 0;

alter table public.profiles
  add column if not exists follow_ups_enabled boolean not null default true;

-- ---------------------------------------------------------------- daily digest

alter table public.profiles
  add column if not exists daily_digest_enabled boolean not null default false,
  add column if not exists daily_digest_hour integer not null default 7,
  add column if not exists last_digest_date date;

alter table public.profiles drop constraint if exists profiles_daily_digest_hour_check;
alter table public.profiles add constraint profiles_daily_digest_hour_check
  check (daily_digest_hour between 0 and 23);
create index if not exists profiles_digest_idx on public.profiles(daily_digest_enabled) where daily_digest_enabled = true;

-- ---------------------------------------------------------------- two-way Telegram
-- A keyed hash of each channel's destination, so an incoming Telegram chat can
-- be matched to its account without decrypting every channel. Existing rows
-- are filled in automatically the first time their chat messages the bot.

alter table public.reminder_channels
  add column if not exists destination_hash text;
create index if not exists reminder_channels_destination_idx on public.reminder_channels(channel_type, destination_hash);

-- ---------------------------------------------------------------- assistant memory
-- recent_log holds raw recent turns; the app condenses it into summary.
-- The old summary column held a raw transcript, so it is moved into the log
-- once, to be condensed on the next conversation.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'conversation_memory' and column_name = 'recent_log'
  ) then
    alter table public.conversation_memory add column recent_log text not null default '';
    update public.conversation_memory set recent_log = coalesce(summary, ''), summary = '';
  end if;
end $$;
