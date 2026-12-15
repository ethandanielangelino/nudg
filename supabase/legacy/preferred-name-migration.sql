-- Adds the name Nudg should use when addressing the account owner.
alter table public.profiles
  add column if not exists preferred_name text;
