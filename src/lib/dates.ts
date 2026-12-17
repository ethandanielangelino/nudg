/**
 * Timezone-aware date helpers shared by chat, recurrence and the reminder worker.
 * Everything here is pure so it can be unit tested with a fixed `now`.
 */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_PATTERN = "january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec";
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/**
 * Regions that write numeric dates month-first (3/4 = March 4). Everywhere else
 * nudg reads them day-first (3/4 = 3 April).
 */
const MONTH_FIRST_ZONES = /^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Juneau|Sitka|Nome|Yakutat|Metlakatla|Adak|Boise|Detroit|Menominee|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+|Puerto_Rico)|Pacific\/(Honolulu|Guam|Saipan|Pago_Pago)|Asia\/Manila|US\/.+)$/;

export function prefersMonthFirst(timezone: string) {
  return MONTH_FIRST_ZONES.test(timezone);
}

/** Minutes the zone is ahead of UTC at the given instant. */
export function zoneOffsetMinutes(instant: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const values = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]));
  return (Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second) - Math.floor(instant / 1000) * 1000) / 60_000;
}

/** Convert a wall-clock date and time in `timezone` to a UTC instant. */
export function zonedWallTimeToUtc(dateKey: string, time: string, timezone: string) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // Two passes settle the offset correctly across DST transitions.
  let instant = guess - zoneOffsetMinutes(guess, timezone) * 60_000;
  instant = guess - zoneOffsetMinutes(instant, timezone) * 60_000;
  return new Date(instant);
}

/** The local calendar date (YYYY-MM-DD) of an instant in `timezone`. */
export function dateKeyInTimezone(value: string | Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/** The local wall-clock time (HH:mm) of an instant in `timezone`. */
export function wallClockInTimezone(value: string | Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.hour}:${values.minute}`;
}

/** The local hour (0-23) of an instant in `timezone`. */
export function localHour(value: string | Date, timezone: string) {
  return Number(wallClockInTimezone(value, timezone).slice(0, 2));
}

export function addDaysToKey(dateKey: string, days: number) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** UTC bounds of a whole local day. */
export function localDateRangeFromKey(dateKey: string, timezone: string) {
  return {
    dateKey,
    start: zonedWallTimeToUtc(dateKey, "00:00", timezone).toISOString(),
    end: zonedWallTimeToUtc(addDaysToKey(dateKey, 1), "00:00", timezone).toISOString(),
  };
}

export function formatAccountClock(value: string, timezone: string, timeFormat: "12h" | "24h") {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hour: timeFormat === "24h" ? "2-digit" : "numeric", minute: "2-digit",
    hourCycle: timeFormat === "24h" ? "h23" : "h12",
  }).format(new Date(value));
}

/** Find a single calendar date mentioned in free text, interpreted in the user's timezone. */
export function requestedLocalDate(message: string, timezone: string, now: Date) {
  const lower = message.toLowerCase().replaceAll(".", "");
  const todayKey = dateKeyInTimezone(now, timezone);
  const currentYear = Number(todayKey.slice(0, 4));
  let year: number, month: number, day: number;

  const relative = lower.match(/\b(today|tomorrow|yesterday)\b/);
  const isoDate = lower.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  const monthNameFirst = lower.match(new RegExp(`\\b(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`));
  const dayNameFirst = lower.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(${MONTH_PATTERN})(?:\\s+(\\d{4}))?\\b`));
  // Ignore time ranges such as "3-4pm" or "10:30-11:30".
  const numeric = lower.match(/(?<![:\d])\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b(?!\s*(?:am|pm|:|h\b))/);
  const weekday = lower.match(/\b(?:(this|next|last)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);

  if (relative) {
    const key = addDaysToKey(todayKey, relative[1] === "tomorrow" ? 1 : relative[1] === "yesterday" ? -1 : 0);
    [year, month, day] = key.split("-").map(Number);
  } else if (isoDate) {
    [year, month, day] = [Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3])];
  } else if (monthNameFirst) {
    month = MONTHS[monthNameFirst[1]];
    day = Number(monthNameFirst[2]);
    year = Number(monthNameFirst[3] || currentYear);
  } else if (dayNameFirst) {
    day = Number(dayNameFirst[1]);
    month = MONTHS[dayNameFirst[2]];
    year = Number(dayNameFirst[3] || currentYear);
  } else if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    if (first > 12) [day, month] = [first, second];
    else if (second > 12) [month, day] = [first, second];
    else if (prefersMonthFirst(timezone)) [month, day] = [first, second];
    else [day, month] = [first, second];
    year = Number(numeric[3] || currentYear);
  } else if (weekday) {
    const [y, m, d] = todayKey.split("-").map(Number);
    const current = new Date(Date.UTC(y, m - 1, d));
    let delta = WEEKDAYS.indexOf(weekday[2]) - current.getUTCDay();
    if (weekday[1] === "next") delta = delta <= 0 ? delta + 7 : delta;
    else if (weekday[1] === "last") delta = delta >= 0 ? delta - 7 : delta;
    else if (delta < 0) delta += 7;
    const key = addDaysToKey(todayKey, delta);
    [year, month, day] = key.split("-").map(Number);
  } else return null;

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  // Reject impossible dates such as 31 February.
  if (addDaysToKey(dateKey, 0) !== dateKey) return null;
  return localDateRangeFromKey(dateKey, timezone);
}

export type ScheduleRange = { dateKey: string; start: string; end: string; label: string };

/** Find the period a schedule question asks about: a day, a week, a month or "upcoming". */
export function requestedScheduleRange(message: string, timezone: string, now: Date): ScheduleRange | null {
  const day = requestedLocalDate(message, timezone, now);
  if (day) {
    const date = new Date(`${day.dateKey}T12:00:00Z`);
    return { ...day, label: date.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }) };
  }
  const lower = message.toLowerCase();
  const todayKey = dateKeyInTimezone(now, timezone);
  const weekMatch = lower.match(/\b(this|next|last)\s+week\b/);
  if (weekMatch) {
    const [y, m, d] = todayKey.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const startKey = addDaysToKey(todayKey, -weekday + (weekMatch[1] === "next" ? 7 : weekMatch[1] === "last" ? -7 : 0));
    const endKey = addDaysToKey(startKey, 7);
    return {
      dateKey: startKey, start: localDateRangeFromKey(startKey, timezone).start, end: localDateRangeFromKey(endKey, timezone).start,
      label: `${weekMatch[1].replace(/^./, (char) => char.toUpperCase())} week`,
    };
  }
  const monthMatch = lower.match(/\b(this|next|last)\s+month\b/);
  if (monthMatch) {
    const [y, m] = todayKey.split("-").map(Number);
    const offset = monthMatch[1] === "next" ? 1 : monthMatch[1] === "last" ? -1 : 0;
    const firstDay = new Date(Date.UTC(y, m - 1 + offset, 1));
    const followingMonth = new Date(Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth() + 1, 1));
    const startKey = firstDay.toISOString().slice(0, 10);
    const endKey = followingMonth.toISOString().slice(0, 10);
    return {
      dateKey: startKey, start: localDateRangeFromKey(startKey, timezone).start, end: localDateRangeFromKey(endKey, timezone).start,
      label: firstDay.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" }),
    };
  }
  if (/\b(upcoming|next\s+(?:few\s+)?days?)\b/i.test(message)) return upcomingRange(now, timezone);
  return null;
}

export function upcomingRange(now: Date, timezone: string): ScheduleRange {
  return {
    dateKey: dateKeyInTimezone(now, timezone), start: now.toISOString(),
    end: new Date(now.getTime() + 60 * 86_400_000).toISOString(), label: "Upcoming · next 60 days",
  };
}
