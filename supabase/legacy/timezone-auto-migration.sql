-- Adds automatic timezone preference used by Nudg.
alter table public.profiles
  add column if not exists timezone_auto boolean not null default true;
