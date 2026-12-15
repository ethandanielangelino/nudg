-- Adds explicit event end behavior while keeping start/end timestamps intact.
-- Existing events remain fixed-end events; finish/no-duration events store
-- end_time equal to start_time and use end_mode for display and editing.

alter table public.events
  add column if not exists end_mode text not null default 'fixed';

alter table public.events
  drop constraint if exists events_end_mode_check;

alter table public.events
  add constraint events_end_mode_check
  check (end_mode in ('fixed', 'finish', 'none'));
