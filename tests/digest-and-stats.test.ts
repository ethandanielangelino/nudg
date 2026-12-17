import { describe, expect, it } from "vitest";
import { buildDigest, digestDue } from "@/lib/digest";
import { attendanceStats } from "@/lib/stats";

describe("digestDue", () => {
  const profile = { timezone: "Asia/Singapore", daily_digest_enabled: true, daily_digest_hour: 7, last_digest_date: "2026-12-14" };

  it("is due at or after the chosen local hour, once a day", () => {
    expect(digestDue(profile, new Date("2026-12-14T22:59:00Z"))).toBe(false); // 06:59 local
    expect(digestDue(profile, new Date("2026-12-14T23:00:00Z"))).toBe(true); // 07:00 local
    expect(digestDue({ ...profile, last_digest_date: "2026-12-15" }, new Date("2026-12-15T01:00:00Z"))).toBe(false);
  });

  it("is never due when turned off", () => {
    expect(digestDue({ ...profile, daily_digest_enabled: false }, new Date("2026-12-15T01:00:00Z"))).toBe(false);
  });
});

describe("buildDigest", () => {
  const now = new Date("2026-12-15T00:00:00Z");
  it("lists the day's events in order, skipping cancelled ones", () => {
    const digest = buildDigest([
      { title: "Lunch", start_time: "2026-12-15T04:00:00Z", end_time: "2026-12-15T05:00:00Z", status: "scheduled" },
      { title: "Standup", start_time: "2026-12-15T01:00:00Z", end_time: "2026-12-15T01:15:00Z", priority: "urgent" },
      { title: "Dropped", start_time: "2026-12-15T02:00:00Z", end_time: "2026-12-15T03:00:00Z", status: "cancelled" },
    ], { timezone: "Asia/Singapore", timeFormat: "24h", name: "Ethan", now });
    expect(digest.markdown).toContain("Good morning, Ethan. You have 2 events today");
    expect(digest.markdown.indexOf("Standup")).toBeLessThan(digest.markdown.indexOf("Lunch"));
    expect(digest.markdown).toContain("**09:00 – 09:15** Standup · Urgent");
    expect(digest.markdown).not.toContain("Dropped");
  });

  it("says so when the day is free", () => {
    expect(buildDigest([], { timezone: "UTC", timeFormat: "12h", now }).markdown).toContain("Nothing is scheduled today");
  });
});

describe("attendanceStats", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const events = [
    { start_time: "2026-12-15T09:00:00Z", status: "attended" },
    { start_time: "2026-12-14T09:00:00Z", status: "attended" },
    { start_time: "2026-12-13T09:00:00Z", status: "cancelled" },
    { start_time: "2026-12-12T09:00:00Z", status: "attended_late" },
    { start_time: "2026-12-11T09:00:00Z", status: "scheduled" },
    { start_time: "2026-12-16T09:00:00Z", status: "scheduled" }, // future: ignored
  ];

  it("counts outcomes and rates", () => {
    const stats = attendanceStats(events, now - 7 * 86_400_000, now);
    expect(stats).toMatchObject({ total: 5, onTime: 2, late: 1, cancelled: 1, noResponse: 1, onTimeStreak: 2 });
    expect(stats.onTimeRate).toBeCloseTo(2 / 3);
    expect(stats.responseRate).toBeCloseTo(4 / 5);
  });

  it("returns null rates when there is nothing to rate", () => {
    const stats = attendanceStats([], 0, now);
    expect(stats.onTimeRate).toBeNull();
    expect(stats.responseRate).toBeNull();
  });
});
