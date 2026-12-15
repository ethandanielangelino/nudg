import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { adminClient } from "@/lib/supabase/admin";
import { processDueReminders, sendDailyDigests } from "@/lib/reminder-worker";
import { extendDueSeries } from "@/lib/series";
import { publicAppOrigin } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return false;
  const expected = Buffer.from(`Bearer ${cronSecret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * The reminder worker, called every minute by Vercel Cron, Supabase Cron or the
 * local dev poller. Each job is isolated so one failing job does not stop the others.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let supabase;
  try { supabase = adminClient(); }
  catch { return NextResponse.json({ error: "Reminder worker is missing its server Supabase credentials." }, { status: 503 }); }

  const origin = publicAppOrigin(request.url);
  const errors: string[] = [];
  const run = async <T,>(name: string, job: () => Promise<T>): Promise<T | null> => {
    try { return await job(); }
    catch (error) {
      const message = error instanceof Error ? error.message : (error as { message?: string })?.message ?? String(error);
      console.error(`Reminder worker job "${name}" failed:`, message);
      errors.push(`${name}: ${message}`);
      return null;
    }
  };

  const reminders = await run("reminders", () => processDueReminders(supabase, origin, 40_000));
  const seriesCreated = await run("recurring events", () => extendDueSeries(supabase));
  const digests = await run("daily digest", () => sendDailyDigests(supabase, origin));

  const processed = reminders ? reminders.sent + reminders.followUps + reminders.retried + reminders.failed : 0;
  return NextResponse.json(
    { processed, ...(reminders ?? {}), seriesCreated: seriesCreated ?? 0, digests: digests ?? 0, ...(errors.length ? { errors } : {}) },
    { status: errors.length && !reminders ? 500 : 200 },
  );
}
