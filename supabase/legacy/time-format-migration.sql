-- Adds the account-wide time display preference used by Nudg.
alter table public.profiles
  add column if not exists time_format text not null default '12h';

alter table public.profiles
  drop constraint if exists profiles_time_format_check;

alter table public.profiles
  add constraint profiles_time_format_check
  check (time_format in ('12h', '24h'));
