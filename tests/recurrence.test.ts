import { describe, expect, it } from "vitest";
import { describeRecurrence, expandOccurrences, normalizeRecurrenceRule, seriesHasMore } from "@/lib/recurrence";

const DAY = 86_400_000;
const keys = (list: Array<{ dateKey: string }>) => list.map((item) => item.dateKey);

describe("expandOccurrences", () => {
  // Monday 7 December 2026, 07:00 in Singapore.
  const anchor = { firstStart: "2026-12-06T23:00:00Z", timezone: "Asia/Singapore" };
  const from = Date.parse("2026-12-01T00:00:00Z");

  it("repeats on chosen weekdays", () => {
    const rule = normalizeRecurrenceRule({ freq: "weekly", by_weekday: [1, 3, 5] })!;
    const result = expandOccurrences(rule, anchor, from, from + 14 * DAY);
    expect(keys(result)).toEqual(["2026-12-07", "2026-12-09", "2026-12-11", "2026-12-14"]);
    expect(result[0].start.toISOString()).toBe("2026-12-06T23:00:00.000Z");
  });

  it("skips weeks for an interval", () => {
    const rule = normalizeRecurrenceRule({ freq: "weekly", interval: 2 })!;
    expect(keys(expandOccurrences(rule, anchor, from, from + 40 * DAY))).toEqual(["2026-12-07", "2026-12-21", "2027-01-04"]);
  });

  it("stops at count and until", () => {
    const daily = normalizeRecurrenceRule({ freq: "daily", count: 3 })!;
    expect(keys(expandOccurrences(daily, anchor, from, from + 30 * DAY))).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    const until = normalizeRecurrenceRule({ freq: "daily", until: "2026-12-09" })!;
    expect(expandOccurrences(until, anchor, from, from + 30 * DAY)).toHaveLength(3);
  });

  it("keeps indexes stable when the window starts later", () => {
    const rule = normalizeRecurrenceRule({ freq: "daily" })!;
    // The window opens at 08:00 Singapore on the 10th, just after that day's 07:00 occurrence.
    const later = expandOccurrences(rule, anchor, Date.parse("2026-12-10T00:00:00Z"), Date.parse("2026-12-12T00:00:00Z"));
    expect(later.map((occurrence) => [occurrence.index, occurrence.dateKey])).toEqual([[4, "2026-12-11"], [5, "2026-12-12"]]);
  });

  it("skips months that lack the day instead of shifting", () => {
    const rule = normalizeRecurrenceRule({ freq: "monthly" })!;
    const result = expandOccurrences(rule, { firstStart: "2027-01-31T09:00:00Z", timezone: "UTC" }, 0, Date.parse("2027-06-01T00:00:00Z"));
    expect(keys(result)).toEqual(["2027-01-31", "2027-03-31", "2027-05-31"]);
  });

  it("keeps the local time across daylight saving", () => {
    const rule = normalizeRecurrenceRule({ freq: "weekly" })!;
    // Monday 2 March 2026, 09:00 New York (EST), then 9 March after DST starts.
    const result = expandOccurrences(rule, { firstStart: "2026-03-02T14:00:00Z", timezone: "America/New_York" }, 0, Date.parse("2026-03-12T00:00:00Z"));
    expect(result.map((occurrence) => occurrence.start.toISOString())).toEqual(["2026-03-02T14:00:00.000Z", "2026-03-09T13:00:00.000Z"]);
  });

  it("reports whether a finished series has more", () => {
    const rule = normalizeRecurrenceRule({ freq: "daily", count: 2 })!;
    expect(seriesHasMore(rule, anchor, Date.parse("2026-12-10T00:00:00Z"))).toBe(false);
  });
});

describe("normalizeRecurrenceRule", () => {
  it("rejects nonsense", () => {
    expect(normalizeRecurrenceRule(null)).toBeNull();
    expect(normalizeRecurrenceRule({ freq: "hourly" })).toBeNull();
    expect(normalizeRecurrenceRule({ freq: "daily", interval: 0 })).toBeNull();
  });

  it("cleans weekdays, caps count and ignores bad dates", () => {
    expect(normalizeRecurrenceRule({ freq: "weekly", by_weekday: [5, 1, 1, 9], count: 9999, until: "soon" }))
      .toEqual({ freq: "weekly", interval: 1, by_weekday: [1, 5], count: 500 });
  });
});

describe("describeRecurrence", () => {
  it("reads naturally", () => {
    expect(describeRecurrence({ freq: "weekly", interval: 1, by_weekday: [1, 2, 3, 4, 5] })).toBe("Every week on weekdays");
    expect(describeRecurrence({ freq: "weekly", interval: 2, by_weekday: [1, 3] })).toBe("Every 2 weeks on Mon, Wed");
    expect(describeRecurrence({ freq: "daily", interval: 1, until: "2027-01-31" })).toBe("Every day until 2027-01-31");
    expect(describeRecurrence({ freq: "monthly", interval: 1, count: 6 })).toBe("Every month, 6 times");
  });
});
