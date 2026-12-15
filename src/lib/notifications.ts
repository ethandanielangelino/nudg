import nodemailer from "nodemailer";
import type { TimeFormat } from "@/lib/time-format";
import { ensureTelegramWebhook, markdownToTelegramHtml, telegramApi, type InlineButton } from "@/lib/telegram";

export interface NotificationPayload {
  to: string; // email, chat_id, webhook_url, or phone number
  title: string;
  description?: string;
  startTime: string;
  timezone?: string;
  timeFormat?: TimeFormat;
  priority?: string;
  category?: string;
  organization?: string;
  project?: string;
  location?: string;
  manageUrl?: string;
  /** Public origin used to register the Telegram webhook for callback buttons. */
  telegramWebhookOrigin?: string;
  /** Signed callback buttons (attend, snooze, cancel), used once the webhook is ready. */
  telegramButtons?: InlineButton[][];
  /** Set on repeat reminders; describes when the next one comes. */
  followUpNote?: string;
  isFollowUp?: boolean;
}

function formatReminderTime(isoTime: string, timezone?: string, timeFormat: TimeFormat = "12h") {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: timeFormat === "24h" ? "2-digit" : "numeric",
    minute: "2-digit",
    hourCycle: timeFormat === "24h" ? "h23" : "h12",
    ...(timezone ? { timeZone: timezone } : {}),
  }).format(new Date(isoTime));
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

// 1. Email via Gmail SMTP (100% Free)
export async function sendEmailReminder(payload: NotificationPayload) {
  if (!process.env.SMTP_EMAIL || !process.env.SMTP_APP_PASSWORD) {
    console.warn("SMTP credentials not configured.");
    return { success: false, error: "SMTP not configured" };
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.SMTP_EMAIL,
      pass: (process.env.SMTP_APP_PASSWORD || "").replace(/\s+/g, ""),
    },
  });

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 20px;">
        <span style="font-size: 24px; font-weight: 800; background: linear-gradient(135deg, #6366f1, #a855f7); -webkit-background-clip: text; -webkit-text-fill-color: transparent;">nudg</span>
      </div>
      <h2 style="color: #0f172a; margin-top: 0;">${payload.isFollowUp ? "Did this happen? " : "⏰ Reminder: "}${escapeHtml(payload.title)}</h2>
      <p style="color: #475569; font-size: 16px; line-height: 24px;">
        ${escapeHtml(payload.description || "You have an upcoming event scheduled.")}
      </p>
      <div style="margin: 20px 0; padding: 16px; background: #f8fafc; border-radius: 8px; border-left: 4px solid #6366f1;">
        <strong style="color: #1e293b;">Time:</strong>
        <span style="color: #475569;">${formatReminderTime(payload.startTime, payload.timezone, payload.timeFormat)}</span>
      </div>
      <table role="presentation" style="width:100%; border-collapse:collapse; color:#475569; font-size:14px;">
        ${payload.priority ? `<tr><td style="padding:5px 0;color:#64748b;">Priority</td><td style="padding:5px 0;text-align:right;text-transform:capitalize;">${escapeHtml(payload.priority)}</td></tr>` : ""}
        ${payload.category ? `<tr><td style="padding:5px 0;color:#64748b;">Category</td><td style="padding:5px 0;text-align:right;text-transform:capitalize;">${escapeHtml(payload.category)}</td></tr>` : ""}
        ${payload.organization ? `<tr><td style="padding:5px 0;color:#64748b;">Organization</td><td style="padding:5px 0;text-align:right;">${escapeHtml(payload.organization)}</td></tr>` : ""}
        ${payload.project ? `<tr><td style="padding:5px 0;color:#64748b;">Project</td><td style="padding:5px 0;text-align:right;">${escapeHtml(payload.project)}</td></tr>` : ""}
        ${payload.location ? `<tr><td style="padding:5px 0;color:#64748b;">Location</td><td style="padding:5px 0;text-align:right;">${escapeHtml(payload.location)}</td></tr>` : ""}
      </table>
      ${payload.manageUrl ? `<div style="margin:24px 0;text-align:center;"><a href="${escapeHtml(payload.manageUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">${payload.isFollowUp ? "Mark attended or cancelled" : "Manage event"}</a></div>` : ""}
      ${payload.followUpNote ? `<p style="color:#64748b;font-size:13px;text-align:center;">${escapeHtml(payload.followUpNote)}</p>` : ""}
      <p style="color: #94a3b8; font-size: 13px; margin-top: 24px;">
        Sent automatically by Nudg • Your Personal AI Schedule Assistant
      </p>
    </div>
  `;

  try {
    const info = await transporter.sendMail({
      from: `"Nudg Assistant" <${process.env.SMTP_EMAIL}>`,
      to: payload.to,
      subject: `${payload.isFollowUp ? "Still on? " : "⏰ Reminder: "}${payload.title}`,
      html,
    });
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error("Email send error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Email delivery failed." };
  }
}

// 2. Telegram via Bot API (100% Free)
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
  const details = [
    payload.priority && `<b>Priority</b>  ${escapeHtml(payload.priority)}`,
    payload.category && `<b>Category</b>  ${escapeHtml(payload.category)}`,
    payload.organization && `<b>Organization</b>  ${escapeHtml(payload.organization)}`,
    payload.project && `<b>Project</b>  ${escapeHtml(payload.project)}`,
    payload.location && `<b>Location</b>  ${escapeHtml(payload.location)}`,
  ].filter(Boolean);
  const messageText = [
    `<b>NUDG</b>  ·  <b>${payload.isFollowUp ? "FOLLOW-UP" : "EVENT REMINDER"}</b>`,
    "",
    `⏰  <b>${escapeHtml(payload.title)}</b>`,
    `<b>When</b>  ${escapeHtml(formatReminderTime(payload.startTime, payload.timezone, payload.timeFormat))}`,
    payload.description ? `\n${escapeHtml(payload.description)}` : "",
    details.length ? `\n${details.join("\n")}` : "",
    "",
    hasActions ? `<i>Use the buttons below to update this event.${payload.followUpNote ? ` ${escapeHtml(payload.followUpNote)}` : ""}</i>` : `<i>To manage this event, open Nudg while connected to your local network.</i>`,
  ].filter(Boolean).join("\n");

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: payload.to,
        text: messageText,
        parse_mode: "HTML",
        ...(hasActions ? {
          reply_markup: { inline_keyboard: [
            ...(callbackActionsReady
              ? payload.telegramButtons!
              : publicManageUrl ? [[{ text: "✓ Attended", url: actionUrl(payload.manageUrl!, "attended") }, { text: "Cancel event", url: actionUrl(payload.manageUrl!, "cancelled") }]] : []),
            ...(publicManageUrl ? [[{ text: "Manage event", url: payload.manageUrl! }]] : []),
          ] },
        } : {}),
      }),
    });

    const data = await res.json();
    return { success: data.ok, error: data.ok ? undefined : data.description || `Telegram rejected the reminder (HTTP ${res.status}).`, data };
  } catch (error) {
    console.error("Telegram send error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Telegram delivery failed." };
  }
}

function actionUrl(manageUrl: string, status: "attended" | "cancelled") {
  const url = new URL(manageUrl);
  url.searchParams.set("action", status);
  return url.toString();
}

// 3. Discord via Webhook (100% Free)
export async function sendDiscordReminder(payload: NotificationPayload) {
  const webhookUrl = payload.to;
  if (!webhookUrl) {
    console.warn("Discord webhook not configured.");
    return { success: false, error: "Discord webhook not configured" };
  }

  let webhook: URL;
  try {
    webhook = new URL(webhookUrl);
  } catch {
    return { success: false, error: "Invalid Discord webhook URL" };
  }
  if (webhook.protocol !== "https:" || !["discord.com", "discordapp.com"].includes(webhook.hostname) || !webhook.pathname.startsWith("/api/webhooks/")) {
    return { success: false, error: "Discord webhook must be hosted on discord.com/api/webhooks" };
  }
  if (payload.manageUrl) webhook.searchParams.set("with_components", "true");

  const embed = {
    title: `${payload.isFollowUp ? "🔁 Follow-up" : "⏰ Reminder"}: ${payload.title}`,
    description: payload.description || "You have an upcoming event scheduled.",
    color: 0x6366f1, // Indigo
    fields: [
      {
        name: "📅 Scheduled Time",
        value: formatReminderTime(payload.startTime, payload.timezone, payload.timeFormat),
        inline: false,
      },
      ...(payload.priority ? [{ name: "Priority", value: payload.priority, inline: true }] : []),
      ...(payload.category ? [{ name: "Category", value: payload.category, inline: true }] : []),
      ...(payload.organization ? [{ name: "Organization", value: payload.organization, inline: true }] : []),
      ...(payload.project ? [{ name: "Project", value: payload.project, inline: true }] : []),
      ...(payload.location ? [{ name: "Location", value: payload.location, inline: false }] : []),
    ],
    footer: {
      text: "Nudg — Personal AI Schedule Assistant",
    },
    timestamp: new Date().toISOString(),
  };

  try {
    const res = await fetch(webhook.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Nudg Assistant",
        embeds: [embed],
        ...(payload.manageUrl ? { components: [{ type: 1, components: [{ type: 2, style: 5, label: payload.isFollowUp ? "Mark attended or cancelled" : "Manage event", url: payload.manageUrl }] }] } : {}),
        allowed_mentions: { parse: [] },
      }),
    });

    return { success: res.ok, status: res.status, error: res.ok ? undefined : `Discord rejected the reminder (HTTP ${res.status}).` };
  } catch (error) {
    console.error("Discord send error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Discord delivery failed." };
  }
}

// 4. WhatsApp via Meta Cloud API (1,000 free conversations/month)
export async function sendWhatsAppReminder(payload: NotificationPayload) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!token || !phoneNumberId) {
    console.warn("WhatsApp credentials not configured.");
    return { success: false, error: "WhatsApp credentials not configured" };
  }

  // Sanitize phone number (strip non-digits)
  const recipient = payload.to.replace(/\D/g, "");
  const templateDetails = [payload.description, payload.priority && `Priority: ${payload.priority}`, payload.category && `Category: ${payload.category}`, payload.organization && `Organization: ${payload.organization}`, payload.project && `Project: ${payload.project}`, payload.location && `Location: ${payload.location}`].filter(Boolean).join(" · ").slice(0, 900);

  try {
    const res = await fetch(
      `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v27.0"}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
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
            : {
                type: "text",
                text: {
                  preview_url: false,
                  body: [payload.isFollowUp ? "NUDG · FOLLOW-UP" : "NUDG · EVENT REMINDER", "", payload.title, payload.description, `Time: ${formatReminderTime(payload.startTime, payload.timezone, payload.timeFormat)}`, payload.priority && `Priority: ${payload.priority}`, payload.category && `Category: ${payload.category}`, payload.organization && `Organization: ${payload.organization}`, payload.project && `Project: ${payload.project}`, payload.location && `Location: ${payload.location}`, payload.manageUrl && `Manage event: ${payload.manageUrl}`, payload.followUpNote].filter(Boolean).join("\n"),
                },
              }),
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

export interface PlainMessage {
  subject: string;
  /** Light Markdown: **bold**, bullet lines and blank-line paragraphs. */
  markdown: string;
  linkUrl?: string;
  linkLabel?: string;
}

/** Send a non-event message (such as the daily digest) through any channel. */
export async function sendPlainMessage(channelType: string, to: string, message: PlainMessage): Promise<{ success: boolean; error?: string }> {
  const plain = message.markdown.replace(/\*\*(.+?)\*\*/g, "$1");
  try {
    if (channelType === "telegram") {
      await telegramApi("sendMessage", {
        chat_id: to,
        text: `<b>NUDG</b>  ·  <b>${escapeHtml(message.subject.toUpperCase())}</b>\n\n${markdownToTelegramHtml(message.markdown)}`,
        parse_mode: "HTML",
        ...(message.linkUrl?.startsWith("https:") ? { reply_markup: { inline_keyboard: [[{ text: message.linkLabel || "Open Nudg", url: message.linkUrl }]] } } : {}),
      });
      return { success: true };
    }
    if (channelType === "discord") {
      const webhook = new URL(to);
      if (webhook.protocol !== "https:" || !["discord.com", "discordapp.com"].includes(webhook.hostname) || !webhook.pathname.startsWith("/api/webhooks/")) {
        return { success: false, error: "Discord webhook must be hosted on discord.com/api/webhooks" };
      }
      const res = await fetch(webhook.toString(), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "Nudg Assistant", embeds: [{ title: message.subject, description: message.markdown.slice(0, 4000), color: 0x6366f1, ...(message.linkUrl ? { url: message.linkUrl } : {}) }], allowed_mentions: { parse: [] } }),
      });
      return { success: res.ok, error: res.ok ? undefined : `Discord rejected the message (HTTP ${res.status}).` };
    }
    if (channelType === "email") {
      if (!process.env.SMTP_EMAIL || !process.env.SMTP_APP_PASSWORD) return { success: false, error: "SMTP not configured" };
      const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: process.env.SMTP_EMAIL, pass: process.env.SMTP_APP_PASSWORD.replace(/\s+/g, "") } });
      const body = escapeHtml(message.markdown).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br/>");
      await transporter.sendMail({
        from: `"Nudg Assistant" <${process.env.SMTP_EMAIL}>`, to, subject: message.subject,
        html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin-top:0;color:#0f172a;">${escapeHtml(message.subject)}</h2><p style="color:#475569;line-height:1.6;">${body}</p>${message.linkUrl ? `<p><a href="${escapeHtml(message.linkUrl)}" style="color:#4f46e5;font-weight:600;">${escapeHtml(message.linkLabel || "Open Nudg")}</a></p>` : ""}</div>`,
      });
      return { success: true };
    }
    if (channelType === "whatsapp") {
      const token = process.env.WHATSAPP_ACCESS_TOKEN;
      const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      if (!token || !phoneNumberId) return { success: false, error: "WhatsApp credentials not configured" };
      // Free-form text only reaches users who messaged the business in the last 24 hours.
      const res = await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v27.0"}/${phoneNumberId}/messages`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to: to.replace(/\D/g, ""), type: "text", text: { preview_url: false, body: [message.subject, "", plain, message.linkUrl].filter(Boolean).join("\n") } }),
      });
      const data = await res.json().catch(() => ({}));
      return { success: res.ok, error: res.ok ? undefined : data?.error?.message || `WhatsApp rejected the message (HTTP ${res.status}).` };
    }
    return { success: false, error: "Unsupported channel." };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Message delivery failed." };
  }
}
