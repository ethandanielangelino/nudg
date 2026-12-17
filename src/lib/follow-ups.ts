/**
 * After the first reminder, nudg follows up until the user marks the event
 * attended or cancelled, at a pace that suits each channel:
 *
 *  - Telegram has one-tap buttons, so it nudges every 5 minutes (up to 12 times).
 *  - Discord checks in every 15 minutes after the start (up to 3 times).
 *  - Email asks once, 30 minutes after the start.
 *  - WhatsApp does not follow up: Meta charges per conversation and blocks
 *    free-form messages outside a 24-hour window.
 *
 * Follow-ups never start before the event does when the first reminder went
 * out long in advance, and stop an hour after the event ends.
 */
export interface FollowUpPolicy { intervalMinutes: number; maxFollowUps: number; startBeforeEvent: boolean }

export const FOLLOW_UP_POLICIES: Record<string, FollowUpPolicy | null> = {
  telegram: { intervalMinutes: 5, maxFollowUps: 12, startBeforeEvent: true },
  discord: { intervalMinutes: 15, maxFollowUps: 3, startBeforeEvent: false },
  email: { intervalMinutes: 30, maxFollowUps: 1, startBeforeEvent: false },
  whatsapp: null,
};

const STOP_AFTER_END_MS = 60 * 60_000;
/** Events with no fixed end are treated as lasting two hours for follow-up purposes. */
const OPEN_ENDED_MS = 2 * 60 * 60_000;

export function nextFollowUpAt(input: {
  channelType: string;
  followUpsSent: number;
  eventStart: string;
  eventEnd: string;
  endMode?: string | null;
  now: number;
}): Date | null {
  const policy = FOLLOW_UP_POLICIES[input.channelType];
  if (!policy || input.followUpsSent >= policy.maxFollowUps) return null;
  const start = Date.parse(input.eventStart);
  if (!Number.isFinite(start)) return null;
  const fixedEnd = input.endMode === "fixed" || input.endMode == null ? Date.parse(input.eventEnd) : NaN;
  const end = Number.isFinite(fixedEnd) && fixedEnd > start ? fixedEnd : start + OPEN_ENDED_MS;
  const interval = policy.intervalMinutes * 60_000;
  // Reminders sent long before the event wait for the event to begin.
  const earliest = policy.startBeforeEvent ? start : start + interval;
  const next = Math.max(input.now + interval, earliest);
  if (next > end + STOP_AFTER_END_MS) return null;
  return new Date(next);
}

export function followUpNote(channelType: string) {
  const policy = FOLLOW_UP_POLICIES[channelType];
  if (!policy) return undefined;
  return policy.maxFollowUps === 1
    ? "nudg will check in once more if you don't respond."
    : `nudg will check in every ${policy.intervalMinutes} minutes until you respond.`;
}
