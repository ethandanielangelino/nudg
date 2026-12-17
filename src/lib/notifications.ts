import nodemailer from "nodemailer";
import type { TimeFormat } from "@/lib/time-format";
import { ensureTelegramWebhook, markdownToTelegramHtml, telegramApi, type InlineButton } from "@/lib/telegram";
import {
  BRAND, discordPlain, discordReminder, emailPlain, emailReminder, escapeHtml, reminderContent, telegramReminder, whatsappPlain, whatsappReminder,
  type PlainMessage, type ReminderInput,
} from "@/lib/messages";

import { primaryOutcome } from "@/lib/event-kind";

export type { PlainMessage } from "@/lib/messages";

/** Wording and layout live in lib/messages; this file only delivers. */
export interface NotificationPayload extends ReminderInput {
  to: string; // email, chat_id, webhook_url, or phone number
  /** Public origin used to register the Telegram webhook for callback buttons. */
  telegramWebhookOrigin?: string;
  /** Signed callback buttons (attend, snooze, cancel), used once the webhook is ready. */
  telegramButtons?: InlineButton[][];
}

/** Used for the WhatsApp template's time parameter. */
function formatReminderTime(isoTime: string, timezone?: string, timeFormat: TimeFormat = "12h") {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: timeFormat === "24h" ? "2-digit" : "numeric",
    minute: "2-digit",
    hourCycle: timeFormat === "24h" ? "h23" : "h12",
    ...(timezone ? { timeZone: timezone } : {}),
  }).format(new Date(isoTime));
}

function mailer() {
  return nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.SMTP_EMAIL, pass: (process.env.SMTP_APP_PASSWORD || "").replace(/\s+/g, "") },
  });
}

const sender = () => `"${BRAND}" <${process.env.SMTP_EMAIL}>`;

/** A checked Discord webhook URL, or null if it isn't one. */
function discordWebhook(to: string) {
  let webhook: URL;
  try { webhook = new URL(to); } catch { return null; }
  if (webhook.protocol !== "https:" || !["discord.com", "discordapp.com"].includes(webhook.hostname) || !webhook.pathname.startsWith("/api/webhooks/")) return null;
  // Link buttons on a webhook message need this flag.
  webhook.searchParams.set("with_components", "true");
  return webhook;
}

function actionUrl(manageUrl: string, status: "attended" | "completed" | "cancelled") {
  const url = new URL(manageUrl);
  url.searchParams.set("action", status);
  return url.toString();
}

// 1. Email via Gmail SMTP
export async function sendEmailReminder(payload: NotificationPayload) {
  if (!process.env.SMTP_EMAIL || !process.env.SMTP_APP_PASSWORD) {
    console.warn("SMTP credentials not configured.");
    return { success: false, error: "SMTP not configured" };
  }
  const message = emailReminder(reminderContent(payload));
  try {
    const info = await mailer().sendMail({ from: sender(), to: payload.to, subject: message.subject, html: message.html, text: message.text });
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error("Email send error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Email delivery failed." };
  }
}

// 2. Telegram via Bot API
export async function sendTelegramReminder(payload: NotificationPayload) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.warn("Telegram bot token not configured.");
    return { success: false, error: "Telegram not configured" };
  }

  let callbackActionsReady = false;
  const publicManageUrl = payload.manageUrl && new URL(payload.manageUrl).protocol === "https:";
  if (payload.telegramWebhookOrigin && payload.telegramButtons?.length) {
    try {
      callbackActionsReady = await ensureTelegramWebhook(payload.telegramWebhookOrigin);
    } catch (error) {
      console.error("Telegram webhook setup failed; using secure event action links:", error instanceof Error ? error.message : error);
    }
  }

  const hasActions = callbackActionsReady || Boolean(publicManageUrl);
  const keyboard = [
    ...(callbackActionsReady
      ? payload.telegramButtons!
      : publicManageUrl ? [[primaryOutcome({ category: payload.category, end_mode: payload.endMode }) === "completed" ? { text: "✓ Done", url: actionUrl(payload.manageUrl!, "completed") } : { text: "✓ Attended", url: actionUrl(payload.manageUrl!, "attended") }, { text: "✕ Cancel event", url: actionUrl(payload.manageUrl!, "cancelled") }]] : []),
    ...(publicManageUrl ? [[{ text: "Open in nudg", url: payload.manageUrl! }]] : []),
  ];

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: payload.to,
        text: telegramReminder(reminderContent(payload), { hasButtons: hasActions }),
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(keyboard.length && !payload.isTest ? { reply_markup: { inline_keyboard: keyboard } } : {}),
      }),
    });
    const data = await res.json();
    return { success: data.ok, error: data.ok ? undefined : data.description || `Telegram rejected the reminder (HTTP ${res.status}).`, data };
  } catch (error) {
    console.error("Telegram send error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Telegram delivery failed." };
  }
}

// 3. Discord via webhook
export async function sendDiscordReminder(payload: NotificationPayload) {
  if (!payload.to) {
    console.warn("Discord webhook not configured.");
    return { success: false, error: "Discord webhook not configured" };
  }
  const webhook = discordWebhook(payload.to);
  if (!webhook) return { success: false, error: "Discord webhook must be hosted on discord.com/api/webhooks" };

  try {
    const res = await fetch(webhook.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(discordReminder(reminderContent(payload), payload.isTest ? undefined : payload.startTime)),
    });
    return { success: res.ok, status: res.status, error: res.ok ? undefined : `Discord rejected the reminder (HTTP ${res.status}).` };
  } catch (error) {
    console.error("Discord send error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Discord delivery failed." };
  }
}

// 4. WhatsApp via Meta Cloud API
export async function sendWhatsAppReminder(payload: NotificationPayload) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) {
    console.warn("WhatsApp credentials not configured.");
    return { success: false, error: "WhatsApp credentials not configured" };
  }

  const recipient = payload.to.replace(/\D/g, "");
  const content = reminderContent(payload);
  // An approved template has fixed wording; it receives the title, details and time.
  const templateDetails = [content.description, content.location && `Where: ${content.location}`, content.meta.join(" · ")].filter(Boolean).join(" · ").slice(0, 900) || "No extra details";

  try {
    const res = await fetch(
      `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v27.0"}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: recipient,
          ...(process.env.WHATSAPP_TEMPLATE_NAME
            ? {
                type: "template",
                template: {
                  name: process.env.WHATSAPP_TEMPLATE_NAME,
                  language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en_US" },
                  components: [{
                    type: "body",
                    parameters: [payload.title, templateDetails, formatReminderTime(payload.startTime, payload.timezone, payload.timeFormat)]
                      .map((text) => ({ type: "text", text })),
                  }, ...(payload.manageUrl && process.env.WHATSAPP_TEMPLATE_MANAGE_BUTTON_INDEX !== undefined ? [{
                    type: "button",
                    sub_type: "url",
                    index: process.env.WHATSAPP_TEMPLATE_MANAGE_BUTTON_INDEX,
                    parameters: [{ type: "text", text: new URL(payload.manageUrl).searchParams.get("token") || "" }],
                  }] : [])],
                },
              }
            : { type: "text", text: { preview_url: false, body: whatsappReminder(content) } }),
        }),
      }
    );
    const data = await res.json();
    return { success: res.ok, data, error: res.ok ? undefined : data?.error?.message || `WhatsApp rejected the reminder (HTTP ${res.status}).` };
  } catch (error) {
    console.error("WhatsApp send error:", error);
    return { success: false, error: error instanceof Error ? error.message : "WhatsApp delivery failed." };
  }
}

/** Send a non-event message (such as the daily agenda) through any channel. */
export async function sendPlainMessage(channelType: string, to: string, message: PlainMessage): Promise<{ success: boolean; error?: string }> {
  try {
    if (channelType === "telegram") {
      await telegramApi("sendMessage", {
        chat_id: to,
        text: `<b>${escapeHtml(message.subject)}</b>\n\n${markdownToTelegramHtml(message.markdown)}`,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(message.linkUrl?.startsWith("https:") ? { reply_markup: { inline_keyboard: [[{ text: message.linkLabel || "Open nudg", url: message.linkUrl }]] } } : {}),
      });
      return { success: true };
    }
    if (channelType === "discord") {
      const webhook = discordWebhook(to);
      if (!webhook) return { success: false, error: "Discord webhook must be hosted on discord.com/api/webhooks" };
      const res = await fetch(webhook.toString(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(discordPlain(message)) });
      return { success: res.ok, error: res.ok ? undefined : `Discord rejected the message (HTTP ${res.status}).` };
    }
    if (channelType === "email") {
      if (!process.env.SMTP_EMAIL || !process.env.SMTP_APP_PASSWORD) return { success: false, error: "SMTP not configured" };
      const email = emailPlain(message);
      await mailer().sendMail({ from: sender(), to, subject: email.subject, html: email.html, text: email.text });
      return { success: true };
    }
    if (channelType === "whatsapp") {
      const token = process.env.WHATSAPP_ACCESS_TOKEN;
      const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      if (!token || !phoneNumberId) return { success: false, error: "WhatsApp credentials not configured" };
      // Free-form text only reaches users who messaged the business in the last 24 hours.
      const res = await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v27.0"}/${phoneNumberId}/messages`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to: to.replace(/\D/g, ""), type: "text", text: { preview_url: false, body: whatsappPlain(message) } }),
      });
      const data = await res.json().catch(() => ({}));
      return { success: res.ok, error: res.ok ? undefined : data?.error?.message || `WhatsApp rejected the message (HTTP ${res.status}).` };
    }
    return { success: false, error: "Unsupported channel." };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Message delivery failed." };
  }
}
