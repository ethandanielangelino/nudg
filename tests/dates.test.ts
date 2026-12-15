import { describe, expect, it } from "vitest";
import {
  localDateRangeFromKey, prefersMonthFirst, requestedLocalDate, requestedScheduleRange, zonedWallTimeToUtc,
} from "@/lib/dates";

// Tuesday 15 December 2026, 10:00 in Singapore (02:00 UTC).
const NOW = new Date("2026-12-15T02:00:00Z");

describe("requestedLocalDate", () => {
  it("resolves today and tomorrow in the user's timezone, not UTC", () => {
    // 02:00 UTC on the 15th is still the 14th in Los Angeles.
    expect(requestedLocalDate("what's on today", "America/Los_Angeles", NOW)?.dateKey).toBe("2026-12-14");
    expect(requestedLocalDate("what's on today", "Asia/Singapore", NOW)?.dateKey).toBe("2026-12-15");
    expect(requestedLocalDate("tomorrow", "Asia/Singapore", NOW)?.dateKey).toBe("2026-12-16");
    expect(requestedLocalDate("yesterday", "Asia/Singapore", NOW)?.dateKey).toBe("2026-12-14");
  });

  it("returns the UTC bounds of the local day", () => {
    const range = requestedLocalDate("today", "Asia/Singapore", NOW)!;
    expect(range.start).toBe("2026-12-14T16:00:00.000Z");
    expect(range.end).toBe("2026-12-15T16:00:00.000Z");
  });

  it("reads month names in either order", () => {
    expect(requestedLocalDate("dentist on December 21", "UTC", NOW)?.dateKey).toBe("2026-12-21");
    expect(requestedLocalDate("21st of dec", "UTC", NOW)?.dateKey).toBe("2026-12-21");
    expect(requestedLocalDate("jan 3, 2027", "UTC", NOW)?.dateKey).toBe("2027-01-03");
  });

  it("prefers an explicit date over a weekday name", () => {
    expect(requestedLocalDate("Monday, December 21", "UTC", NOW)?.dateKey).toBe("2026-12-21");
  });

  it("reads ambiguous numeric dates by region", () => {
    expect(requestedLocalDate("3/4", "Asia/Singapore", NOW)?.dateKey).toBe("2026-04-03");
    expect(requestedLocalDate("3/4", "America/New_York", NOW)?.dateKey).toBe("2026-03-04");
    // Unambiguous either way.
    expect(requestedLocalDate("25/12", "America/New_York", NOW)?.dateKey).toBe("2026-12-25");
    expect(requestedLocalDate("12/25", "Europe/London", NOW)?.dateKey).toBe("2026-12-25");
  });

  it("does not mistake a time range for a date", () => {
    expect(requestedLocalDate("call 3-4pm", "UTC", NOW)).toBeNull();
    expect(requestedLocalDate("meeting 10:30-11:30", "UTC", NOW)).toBeNull();
  });

  it("rejects impossible dates", () => {
    expect(requestedLocalDate("2027-02-31", "UTC", NOW)).toBeNull();
    expect(requestedLocalDate("31/2", "UTC", NOW)).toBeNull();
  });

  it("handles weekday names relative to today", () => {
    // Today is Tuesday 15 December.
    expect(requestedLocalDate("tuesday", "UTC", NOW)?.dateKey).toBe("2026-12-15");
    expect(requestedLocalDate("next tuesday", "UTC", NOW)?.dateKey).toBe("2026-12-22");
    expect(requestedLocalDate("friday", "UTC", NOW)?.dateKey).toBe("2026-12-18");
    expect(requestedLocalDate("last monday", "UTC", NOW)?.dateKey).toBe("2026-12-14");
  });
});

describe("requestedScheduleRange", () => {
  it("covers a Sunday-to-Sunday week", () => {
    const range = requestedScheduleRange("what's on next week", "UTC", NOW)!;
    expect(range.start).toBe("2026-12-20T00:00:00.000Z");
    expect(range.end).toBe("2026-12-27T00:00:00.000Z");
  });

  it("covers a whole month across a year boundary", () => {
    const range = requestedScheduleRange("anything next month", "UTC", NOW)!;
    expect(range.start).toBe("2027-01-01T00:00:00.000Z");
    expect(range.end).toBe("2027-02-01T00:00:00.000Z");
    expect(range.label).toBe("January 2027");
  });
});

describe("timezone conversion", () => {
  it("converts wall-clock times on both sides of a DST change", () => {
    expect(zonedWallTimeToUtc("2026-03-07", "09:00", "America/New_York").toISOString()).toBe("2026-03-07T14:00:00.000Z");
    expect(zonedWallTimeToUtc("2026-03-09", "09:00", "America/New_York").toISOString()).toBe("2026-03-09T13:00:00.000Z");
  });

  it("gives the DST-change day its real 23-hour length", () => {
    const day = localDateRangeFromKey("2026-03-08", "America/New_York");
    expect(Date.parse(day.end) - Date.parse(day.start)).toBe(23 * 3_600_000);
  });

  it("knows which regions write month first", () => {
    expect(prefersMonthFirst("America/Chicago")).toBe(true);
    expect(prefersMonthFirst("America/Indiana/Indianapolis")).toBe(true);
    expect(prefersMonthFirst("America/Toronto")).toBe(false);
    expect(prefersMonthFirst("Asia/Singapore")).toBe(false);
  });
});
