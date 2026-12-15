import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { applyEventStatus, resetEventStatus, type RequestedStatus } from "@/lib/event-status";

const REQUESTED: RequestedStatus[] = ["attended", "completed", "cancelled"];

/**
 * Set an event's outcome from inside the app: attended, completed or cancelled,
 * or "scheduled" to undo. Uses the same rules as Telegram buttons and reminder links.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await request.json().catch(() => ({}));
    const id = typeof body.id === "string" ? body.id : "";
    const status = body.status;
    if (!id) return NextResponse.json({ error: "Event ID is required." }, { status: 400 });
    if (status !== "scheduled" && !REQUESTED.includes(status)) {
      return NextResponse.json({ error: "Choose attended, completed, cancelled or scheduled." }, { status: 400 });
    }

    const outcome = status === "scheduled"
      ? await resetEventStatus(supabase, user.id, id)
      : await applyEventStatus(supabase, user.id, id, status);

    if (outcome.kind === "missing") return NextResponse.json({ error: "This event no longer exists." }, { status: 404 });
    if (outcome.kind === "unchanged") {
      const same = outcome.status === status || (status === "attended" && outcome.status === "attended_late");
      if (!same) {
        return NextResponse.json({
          error: `This event is already marked ${outcome.status.replaceAll("_", " ")}. Undo that first.`,
          event: outcome.event,
        }, { status: 409 });
      }
    }
    return NextResponse.json({
      event: outcome.event,
      reminderWarning: "reminderWarning" in outcome ? outcome.reminderWarning ?? null : null,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update the event." }, { status: 500 });
  }
}
