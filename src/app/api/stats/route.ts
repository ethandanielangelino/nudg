import { NextResponse } from "next/server";
import { attendanceStats } from "@/lib/stats";
import { createClient } from "@/lib/supabase/server";

/** GET /api/stats: attendance for the last 7 and 30 days. */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const now = Date.now();
  const monthAgo = now - 30 * 86_400_000;
  const { data, error } = await supabase.from("events").select("start_time,status").eq("user_id", user.id)
    .gte("start_time", new Date(monthAgo).toISOString()).lt("start_time", new Date(now).toISOString()).limit(2000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    week: attendanceStats(data ?? [], now - 7 * 86_400_000, now),
    month: attendanceStats(data ?? [], monthAgo, now),
  });
}
