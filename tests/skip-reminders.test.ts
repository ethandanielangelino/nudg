import { describe, expect, it } from "vitest";
import { skipReminders } from "@/lib/reminders";

describe("skipReminders", () => {
  it("stores skipped when the database allows it", async () => {
    const tried: string[] = [];
    const result = await skipReminders(async (status) => { tried.push(status); return { error: null }; });
    expect(tried).toEqual(["skipped"]);
    expect(result.error).toBeNull();
  });

  it("falls back to failed on a database that predates the skipped status", async () => {
    const tried: string[] = [];
    const result = await skipReminders(async (status) => {
      tried.push(status);
      return status === "skipped" ? { error: { code: "23514", message: "violates check constraint" } } : { error: null };
    });
    expect(tried).toEqual(["skipped", "failed"]);
    expect(result.error).toBeNull();
  });

  it("does not retry other errors", async () => {
    const tried: string[] = [];
    const result = await skipReminders(async (status) => { tried.push(status); return { error: { code: "42501", message: "denied" } }; });
    expect(tried).toEqual(["skipped"]);
    expect(result.error?.code).toBe("42501");
  });
});
