import { createHmac } from "node:crypto";

/**
 * Purpose-specific signing keys.
 *
 * Every signed value nudg hands out (reminder links, Telegram buttons, the
 * Telegram webhook secret) uses its own key derived from ACTION_SIGNING_SECRET.
 * CRON_SECRET is only used to authenticate the reminder worker, so rotating it
 * no longer breaks links that were already sent.
 *
 * During migration, a deployment without ACTION_SIGNING_SECRET falls back to
 * CRON_SECRET (with a one-time warning) so existing setups keep working.
 */
export type SigningPurpose = "event-link" | "telegram-button" | "telegram-webhook" | "telegram-link";

let warnedAboutFallback = false;

function masterSecret() {
  const dedicated = process.env.ACTION_SIGNING_SECRET;
  if (dedicated) return dedicated;
  const fallback = process.env.CRON_SECRET || process.env.CHANNEL_CONFIG_ENCRYPTION_KEY;
  if (!fallback) throw new Error("ACTION_SIGNING_SECRET is not configured.");
  if (!warnedAboutFallback) {
    warnedAboutFallback = true;
    console.warn("ACTION_SIGNING_SECRET is not set; falling back to CRON_SECRET for signed links. Set a dedicated secret.");
  }
  return fallback;
}

export function signingKey(purpose: SigningPurpose) {
  return createHmac("sha256", masterSecret()).update(`nudg:${purpose}:v2`).digest();
}

export function sign(purpose: SigningPurpose, value: string) {
  return createHmac("sha256", signingKey(purpose)).update(value).digest();
}
