-- Complete Nudg account preference migration.
-- Run once in the Supabase SQL Editor.

alter table public.profiles
  add column if not exists timezone_auto boolean not null default true,
  add column if not exists preferred_name text,
  add column if not exists time_format text not null default '12h';

alter table public.profiles
  drop constraint if exists profiles_time_format_check;

alter table public.profiles
  add constraint profiles_time_format_check
  check (time_format in ('12h', '24h'));
