import { NextResponse } from "next/server";
import { normalizeFacts } from "@/lib/chat/memory";
import { createClient } from "@/lib/supabase/server";

/** GET /api/memory: what the assistant remembers about the signed-in user. */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await supabase.from("conversation_memory").select("summary,key_facts,updated_at").eq("user_id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ facts: normalizeFacts(data?.key_facts), summary: data?.summary ?? "", updatedAt: data?.updated_at ?? null });
}

/**
 * DELETE /api/memory?fact=<text>  forgets one fact.
 * DELETE /api/memory              forgets everything (facts, summary and recent notes).
 */
export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const fact = new URL(request.url).searchParams.get("fact");
  if (fact !== null) {
    const { data } = await supabase.from("conversation_memory").select("key_facts").eq("user_id", user.id).maybeSingle();
    const facts = normalizeFacts(data?.key_facts).filter((existing) => existing !== fact);
    const { error } = await supabase.from("conversation_memory").update({ key_facts: facts, updated_at: new Date().toISOString() }).eq("user_id", user.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ facts });
  }
  const { error } = await supabase.from("conversation_memory")
    .update({ key_facts: [], summary: "", recent_log: "", updated_at: new Date().toISOString() }).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ facts: [] });
}
