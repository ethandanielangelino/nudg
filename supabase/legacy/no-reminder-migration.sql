-- Adds a per-event switch for completely disabling reminders.
-- Existing events keep their current reminder behavior.

alter table public.events
  add column if not exists reminder_enabled boolean not null default true;
  