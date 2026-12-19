-- A reminder that nudg deliberately did not send (the event was marked
-- attended, completed or cancelled first, reminders were turned off, or no
-- channel was ready) is "skipped". "failed" now only means a channel rejected
-- the message. Safe to run more than once.

alter table public.reminders drop constraint if exists reminders_status_check;
alter table public.reminders add constraint reminders_status_check
  check (status in ('pending', 'processing', 'sent', 'failed', 'skipped'));

-- Relabel reminders that older versions stopped on purpose but stored as failed.
update public.reminders
set status = 'skipped'
where status = 'failed'
  and (
    last_error like 'Event %'
    or last_error in (
      'No reminder requested for this event.',
      'No active reminder channel is configured.',
      'Reminder channel is disabled or has no destination.'
    )
  );
