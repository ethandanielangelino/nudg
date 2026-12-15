import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // Skip static assets, and the machine-to-machine endpoints (reminder worker
    // and Telegram webhook) that authenticate with their own secrets.
    "/((?!_next/static|_next/image|favicon.ico|api/cron|api/telegram|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
