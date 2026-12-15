import { createTelegramWebhookSecret } from "@/lib/event-actions";

export type InlineButton = { text: string; callback_data: string } | { text: string; url: string };

export async function telegramApi<T = unknown>(method: string, body: Record<string, unknown>): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Telegram bot is not configured.");
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json() as { ok?: boolean; description?: string; result?: T };
  if (!response.ok || !result.ok) throw new Error(result.description || `Telegram ${method} failed (HTTP ${response.status}).`);
  return result.result as T;
}

export function escapeTelegramHtml(value: string) {
  return value.replace(/[&<>]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character] ?? character);
}

/** Telegram's HTML mode supports only a few tags; convert the assistant's light Markdown. */
export function markdownToTelegramHtml(markdown: string) {
  return escapeTelegramHtml(markdown)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|\s)_(.+?)_(?=\s|$)/g, "$1<i>$2</i>")
    .replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>")
    .replace(/^\s*[-*]\s+/gm, "• ");
}

export function publicAppOrigin(requestUrl?: string) {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    try {
      const url = new URL(configured);
      if (!url.hostname.includes("localhost")) return url.origin;
    } catch { /* fall through */ }
  }
  return requestUrl ? new URL(requestUrl).origin : configured || "http://localhost:3000";
}

const configuredWebhooks = new Set<string>();

/**
 * Register the bot webhook so buttons and incoming messages reach Nudg.
 * Telegram only accepts HTTPS URLs, so local development skips this.
 * Returns true when the webhook is ready.
 */
export async function ensureTelegramWebhook(origin: string, force = false) {
  if (!process.env.TELEGRAM_BOT_TOKEN) return false;
  const url = new URL("/api/telegram/webhook", origin);
  if (url.protocol !== "https:") return false;
  if (!force && configuredWebhooks.has(url.toString())) return true;
  await telegramApi("setWebhook", {
    url: url.toString(),
    secret_token: createTelegramWebhookSecret(),
    allowed_updates: ["callback_query", "message"],
  });
  configuredWebhooks.add(url.toString());
  return true;
}
