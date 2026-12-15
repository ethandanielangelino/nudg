import { after, NextResponse } from "next/server";
import { applyConfirmation, type ConfirmationKind } from "@/lib/chat/confirmations";
import { summarizeMemory } from "@/lib/chat/memory";
import { loadChatProfile, runChatTurn } from "@/lib/chat/pipeline";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

/** Map the client's request body onto a confirmation, if it is one. */
function confirmationFrom(body: Record<string, unknown>): { kind: ConfirmationKind; payload?: unknown } | null {
  if (body.confirmEventBulkDelete) return { kind: "bulk_delete" };
  if (body.confirmEventDelete) return { kind: "delete" };
  if (body.confirmEventEdit) return { kind: "edit", payload: body.confirmEventEdit };
  if (body.confirmEvents) return { kind: "events", payload: body.confirmEvents };
  if (body.confirmEvent) return { kind: "event", payload: body.confirmEvent };
  if (body.discardProposal) return { kind: "discard" };
  return null;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await request.json() as Record<string, unknown>;
    const profile = await loadChatProfile(supabase, user.id);

    const confirmation = confirmationFrom(body);
    if (confirmation) {
      const outcome = await applyConfirmation(supabase, user.id, {
        ...confirmation,
        confirmationId: typeof body.confirmationId === "string" ? body.confirmationId : "",
        deleteSeries: body.deleteSeries === true,
      }, profile.timezone);
      return NextResponse.json(outcome.body, { status: outcome.status });
    }

    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) return NextResponse.json({ error: "Message is required" }, { status: 400 });

    const result = await runChatTurn(supabase, user.id, message, profile);
    // Condense long-term memory after the reply has been sent.
    if (result.summarizeMemory) after(() => summarizeMemory(supabase, user.id));
    return NextResponse.json({ message: result.message, action: result.action });
  } catch (error) {
    console.error("Chat error:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Chat request failed." }, { status: 500 });
  }
}
