import { describe, expect, it } from "vitest";
import { isTaskLike, primaryOutcome } from "@/lib/event-kind";
import { emailReminder, reminderContent } from "@/lib/messages";

describe("attended or completed", () => {
  it("treats deadlines, open-ended and one-time items as tasks", () => {
    expect(primaryOutcome({ category: "deadline", end_mode: "fixed" })).toBe("completed");
    expect(primaryOutcome({ category: "general", end_mode: "finish" })).toBe("completed");
    expect(primaryOutcome({ category: "personal", end_mode: "none" })).toBe("completed");
  });

  it("treats timed events as things you attend", () => {
    expect(primaryOutcome({ category: "meeting", end_mode: "fixed" })).toBe("attended");
    expect(primaryOutcome({ category: "general" })).toBe("attended");
    expect(isTaskLike({})).toBe(false);
  });

  it("asks a task's follow-up whether it is done", () => {
    const base = { title: "Submit report", startTime: "2026-12-15T07:00:00Z", timezone: "UTC", manageUrl: "https://nudg.example/event-action?token=t", isFollowUp: true };
    const later = new Date("2026-12-15T07:30:00Z");
    const task = reminderContent({ ...base, category: "deadline" }, later);
    expect(task.headline).toBe("Is it done?");
    expect(task.actions[0]).toMatchObject({ label: "Mark done" });
    expect(task.actions[0].url).toContain("action=completed");
    expect(emailReminder(task).subject).toBe("Is it done? Submit report");
    const meeting = reminderContent({ ...base, category: "meeting", endMode: "fixed" }, later);
    expect(meeting.headline).toBe("Did you make it?");
    expect(meeting.actions[0].url).toContain("action=attended");
  });
});
