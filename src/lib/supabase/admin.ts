import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Service-role client for server jobs that act without a user session
 * (the reminder worker, Telegram webhook and signed event links).
 * Every query made with it must filter by user_id itself.
 */
export function adminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Server database credentials are not configured.");
  return createClient(url.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, ""), key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
