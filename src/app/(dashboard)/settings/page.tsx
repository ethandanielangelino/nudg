"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Bell,
  Mail,
  Send,
  Gamepad2,
  MessageCircle,
  Check,
  Save,
  Clock,
  MapPin,
  Brain,
  X,
} from "lucide-react";
import { useTimeFormat } from "@/components/time-format-provider";

interface ChannelConfig {
  email: string;
  telegramChatId: string;
  discordWebhook: string;
  whatsappPhone: string;
}

interface SettingsBaseline {
  preferredName: string;
  timezone: string;
  timezoneAuto: boolean;
  leadTime: string;
  timeFormat: "12h" | "24h";
  followUpsEnabled: boolean;
  dailyDigestEnabled: boolean;
  dailyDigestHour: string;
  config: ChannelConfig;
  activeChannels: Record<string, boolean>;
}

const COMMON_TIMEZONES = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Toronto",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

export default function SettingsPage() {
  const { timeFormat, setTimeFormat } = useTimeFormat();
  const [preferredName, setPreferredName] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [timezoneAuto, setTimezoneAuto] = useState(true);
  const [detectedTimezone, setDetectedTimezone] = useState("UTC");
  const [timezoneOptions, setTimezoneOptions] = useState(COMMON_TIMEZONES);
  const [leadTime, setLeadTime] = useState("15");
  const [followUpsEnabled, setFollowUpsEnabled] = useState(true);
  const [dailyDigestEnabled, setDailyDigestEnabled] = useState(false);
  const [dailyDigestHour, setDailyDigestHour] = useState("7");
  const [configuredChannels, setConfiguredChannels] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // Channels
  const [config, setConfig] = useState<ChannelConfig>({
    email: "",
    telegramChatId: "",
    discordWebhook: "",
    whatsappPhone: "",
  });

  const [activeChannels, setActiveChannels] = useState<{ [key: string]: boolean }>({
    email: true,
    telegram: false,
    discord: false,
    whatsapp: false,
  });

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [testingChannel, setTestingChannel] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<SettingsBaseline | null>(null);

  const hasChanges = baseline !== null && (
    preferredName.trim() !== baseline.preferredName ||
    timezoneAuto !== baseline.timezoneAuto ||
    (!timezoneAuto && timezone !== baseline.timezone) ||
    leadTime !== baseline.leadTime ||
    timeFormat !== baseline.timeFormat ||
    followUpsEnabled !== baseline.followUpsEnabled ||
    dailyDigestEnabled !== baseline.dailyDigestEnabled ||
    dailyDigestHour !== baseline.dailyDigestHour ||
    config.email !== baseline.config.email ||
    config.telegramChatId !== baseline.config.telegramChatId ||
    config.discordWebhook !== baseline.config.discordWebhook ||
    config.whatsappPhone !== baseline.config.whatsappPhone ||
    activeChannels.email !== baseline.activeChannels.email ||
    activeChannels.telegram !== baseline.activeChannels.telegram ||
    activeChannels.discord !== baseline.activeChannels.discord ||
    activeChannels.whatsapp !== baseline.activeChannels.whatsapp
  );

  const missingDestinations = [
    activeChannels.email && !config.email.trim() ? "Email" : null,
    activeChannels.telegram && !config.telegramChatId.trim() ? "Telegram" : null,
    activeChannels.discord && !config.discordWebhook.trim() && !configuredChannels.discord ? "Discord" : null,
    activeChannels.whatsapp && !config.whatsappPhone.trim() ? "WhatsApp" : null,
  ].filter((label): label is string => Boolean(label));

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/settings");
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load settings.");
        if (cancelled) return;
        const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const supported = typeof Intl.supportedValuesOf === "function"
          ? Intl.supportedValuesOf("timeZone")
          : [];
        setDetectedTimezone(browserTimezone);
        setTimezone(browserTimezone);
        setTimezoneOptions(Array.from(new Set([browserTimezone, ...COMMON_TIMEZONES, ...supported])));
        setConfig(data.values);
        setActiveChannels(data.activeChannels);
        setConfiguredChannels(data.configuredChannels);
        setTimezoneAuto(data.timezoneAuto !== false);
        setTimezone(data.timezoneAuto !== false ? browserTimezone : (data.timezone || browserTimezone));
        if (data.timezoneAuto !== false && data.timezone !== browserTimezone) {
          await fetch("/api/settings", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ timezone: browserTimezone, timezoneAuto: true }),
          });
        }
        setLeadTime(data.leadTime || "15");
        setPreferredName(data.preferredName || "");
        setFollowUpsEnabled(data.followUpsEnabled !== false);
        setDailyDigestEnabled(data.dailyDigestEnabled === true);
        setDailyDigestHour(String(data.dailyDigestHour ?? 7));
        const savedTimeFormat = data.timeFormat === "24h" ? "24h" : "12h";
        if (data.timeFormat === "12h" || data.timeFormat === "24h") setTimeFormat(savedTimeFormat);
        const savedTimezone = data.timezoneAuto !== false ? browserTimezone : (data.timezone || browserTimezone);
        setBaseline({
          preferredName: data.preferredName || "",
          timezone: savedTimezone,
          timezoneAuto: data.timezoneAuto !== false,
          leadTime: data.leadTime || "15",
          timeFormat: savedTimeFormat,
          followUpsEnabled: data.followUpsEnabled !== false,
          dailyDigestEnabled: data.dailyDigestEnabled === true,
          dailyDigestHour: String(data.dailyDigestHour ?? 7),
          config: {
            email: data.values.email || "",
            telegramChatId: data.values.telegramChatId || "",
            discordWebhook: "",
            whatsappPhone: data.values.whatsappPhone || "",
          },
          activeChannels: {
            email: Boolean(data.activeChannels.email),
            telegram: Boolean(data.activeChannels.telegram),
            discord: Boolean(data.activeChannels.discord),
            whatsapp: Boolean(data.activeChannels.whatsapp),
          },
        });
      } catch (error) {
        if (!cancelled) setFormError(error instanceof Error ? error.message : "Could not load settings.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [setTimeFormat]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setFormError(null);
    try {
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timezone: timezoneAuto ? detectedTimezone : timezone,
          timezoneAuto,
          preferredName: preferredName.trim(),
          leadTime,
          timeFormat,
          followUpsEnabled,
          dailyDigestEnabled,
          dailyDigestHour: Number(dailyDigestHour),
          values: config,
          activeChannels,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save settings.");
      setTimeFormat(timeFormat);
      setConfig((current) => ({ ...current, discordWebhook: "" }));
      setConfiguredChannels((current) => ({
        ...current,
        email: Boolean(config.email),
        telegram: Boolean(config.telegramChatId),
        discord: Boolean(config.discordWebhook) || current.discord,
        whatsapp: Boolean(config.whatsappPhone),
      }));
      if (!data.preferencesWarning) {
        setBaseline({
          preferredName: preferredName.trim(),
          timezone: timezoneAuto ? detectedTimezone : timezone,
          timezoneAuto,
          leadTime,
          timeFormat,
          followUpsEnabled,
          dailyDigestEnabled,
          dailyDigestHour,
          config: {
            email: config.email,
            telegramChatId: config.telegramChatId,
            discordWebhook: "",
            whatsappPhone: config.whatsappPhone,
          },
          activeChannels: { ...activeChannels },
        });
        window.dispatchEvent(
          new CustomEvent("nudg:preferred-name", {
            detail: preferredName.trim(),
          })
        );
      }
      setStatusMsg(data.preferencesWarning || data.reminderWarning || "Preferences saved.");
      window.setTimeout(() => setStatusMsg(null), 4000);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestReminder(type: string) {
    const destination = type === "email" ? config.email
      : type === "telegram" ? config.telegramChatId
      : type === "discord" ? (configuredChannels.discord || Boolean(config.discordWebhook))
      : config.whatsappPhone;
    if (!destination) {
      setFormError(`Add and save a destination for ${type} before testing it.`);
      return;
    }
    setTestingChannel(type);
    setFormError(null);
    setStatusMsg(null);

    try {
      const res = await fetch("/api/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel_type: type }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "The test notification could not be sent.");
      setStatusMsg(`Test notification sent to ${type}.`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Test notification failed.");
    } finally {
      setTestingChannel(null);
    }
  }

  const toggleChannelActive = (type: string) => {
    setActiveChannels((prev) => ({ ...prev, [type]: !prev[type] }));
  };

  return (
    <div className="p-6 md:p-8 max-w-4xl mx-auto space-y-8">
      {/* ── Header ── */}
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
          Settings & Channels
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Configure where and when Nudg sends your reminders.
        </p>
      </div>

      {loading && <p className="text-xs text-muted-foreground">Loading saved preferences…</p>}
      {formError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{formError}</p>}

      <form onSubmit={handleSaveSettings} className="space-y-8">
        {/* ── Reminder Channels Section ── */}
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Bell className="h-5 w-5 text-primary" />
            Reminder Channels
          </h2>
          <p className="text-xs text-muted-foreground">
            Enable the channels you want Nudg to use when alerting you for upcoming schedule items.
          </p>

          <div className="grid grid-cols-1 gap-4">
            {/* 1. Email */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/10 text-blue-500">
                    <Mail className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      Email (Gmail)
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Free delivery via SMTP
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={activeChannels.email}
                  onChange={() => toggleChannelActive("email")}
                  className="h-5 w-5 rounded border-border accent-primary cursor-pointer"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <input
                  type="email"
                  value={config.email}
                  onChange={(e) => setConfig({ ...config, email: e.target.value })}
                  placeholder="your.email@example.com"
                  className="flex-1 rounded-xl border border-border bg-secondary/50 px-3.5 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  type="button"
                  disabled={testingChannel === "email"}
                  onClick={() => handleTestReminder("email")}
                  className="rounded-xl border border-border bg-secondary px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary/80 transition"
                >
                  {testingChannel === "email" ? "Sending..." : "Test"}
                </button>
              </div>
            </div>

            {/* 2. Telegram */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-500">
                    <Send className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      Telegram Bot
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      100% free instant alerts
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={activeChannels.telegram}
                  onChange={() => toggleChannelActive("telegram")}
                  className="h-5 w-5 rounded border-border accent-primary cursor-pointer"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <input
                  type="text"
                  value={config.telegramChatId}
                  onChange={(e) =>
                    setConfig({ ...config, telegramChatId: e.target.value })
                  }
                  placeholder="Your Telegram Chat ID (e.g. 123456789)"
                  className="flex-1 rounded-xl border border-border bg-secondary/50 px-3.5 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  type="button"
                  disabled={testingChannel === "telegram"}
                  onClick={() => handleTestReminder("telegram")}
                  className="rounded-xl border border-border bg-secondary px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary/80 transition"
                >
                  {testingChannel === "telegram" ? "Sending..." : "Test"}
                </button>
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                Don’t know your chat ID? Send any message to the Nudg bot and it will reply with it. Once linked, you can also message the bot to schedule events, ask about your day, and tap buttons to confirm, snooze or mark events attended.
              </p>
            </div>

            {/* 3. Discord */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-500">
                    <Gamepad2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      Discord Webhook
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Reminders in a server text channel
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={activeChannels.discord}
                  onChange={() => toggleChannelActive("discord")}
                  className="h-5 w-5 rounded border-border accent-primary cursor-pointer"
                />
              </div>
              <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.045] px-3.5 py-3 text-xs leading-5 text-muted-foreground">
                <p><span className="font-semibold text-foreground">Setup note:</span> Discord reminders are posted to a server text channel using a webhook. They cannot be sent as personal DMs. Create a private server and a dedicated channel if you want a personal, separate destination. Anyone who can view that channel can see the reminders.</p>
                <details className="group mt-2">
                  <summary className="w-fit cursor-pointer select-none font-semibold text-primary hover:underline">Show the setup steps</summary>
                  <ol className="mt-3 list-decimal space-y-2.5 pl-5 marker:font-semibold marker:text-primary">
                    <li><span className="font-medium text-foreground">Create a private server.</span> In Discord, select <span className="font-medium">Add a Server (+)</span> → <span className="font-medium">Create My Own</span> → <span className="font-medium">For me and my friends</span>. Give it a name, such as “My Nudg Reminders.” Leave it invite-only and don’t share an invite unless you want others to access it. <a href="https://support.discord.com/hc/en-us/articles/204849977-How-do-I-create-a-server" target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">Discord’s server setup guide</a>.</li>
                    <li><span className="font-medium text-foreground">Create a text channel.</span> Add a channel named <code className="rounded bg-secondary px-1 py-0.5">nudg-reminders</code>. If other people are in the server, make this channel private and allow only the people who should see your reminders.</li>
                    <li><span className="font-medium text-foreground">Create a webhook for that channel.</span> Open <span className="font-medium">Server Settings → Integrations → Webhooks → New Webhook</span>. Select <code className="rounded bg-secondary px-1 py-0.5">#nudg-reminders</code>, then choose <span className="font-medium">Copy Webhook URL</span>. <a href="https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks" target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">Discord’s webhook guide</a>.</li>
                    <li><span className="font-medium text-foreground">Connect it to Nudg.</span> Paste the copied URL into the Discord Webhook field here, then select <span className="font-medium">Save preferences</span>.</li>
                    <li><span className="font-medium text-foreground">Verify delivery.</span> Select <span className="font-medium">Test</span>. When the test message arrives in the selected channel, leave Discord enabled to receive event reminders there.</li>
                  </ol>
                  <p className="mt-3 border-t border-border/70 pt-2.5 text-[11px]">Treat the webhook URL like a password: anyone who has it can post to its channel. If it is exposed, delete or regenerate the webhook in Discord and replace it here.</p>
                </details>
              </div>
              <div className="flex gap-2 pt-2">
                <input
                  type="url"
                  value={config.discordWebhook}
                  onChange={(e) =>
                    setConfig({ ...config, discordWebhook: e.target.value })
                  }
                  placeholder={configuredChannels.discord ? "Saved securely · enter a new URL to replace" : "https://discord.com/api/webhooks/..."}
                  className="flex-1 rounded-xl border border-border bg-secondary/50 px-3.5 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  type="button"
                  disabled={testingChannel === "discord"}
                  onClick={() => handleTestReminder("discord")}
                  className="rounded-xl border border-border bg-secondary px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary/80 transition"
                >
                  {testingChannel === "discord" ? "Sending..." : "Test"}
                </button>
              </div>
            </div>

            {/* 4. WhatsApp */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-500">
                    <MessageCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      WhatsApp (Meta Cloud API)
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      1,000 free conversations/month
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={activeChannels.whatsapp}
                  onChange={() => toggleChannelActive("whatsapp")}
                  className="h-5 w-5 rounded border-border accent-primary cursor-pointer"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <input
                  type="tel"
                  value={config.whatsappPhone}
                  onChange={(e) =>
                    setConfig({ ...config, whatsappPhone: e.target.value })
                  }
                  placeholder="+1234567890 (with country code)"
                  className="flex-1 rounded-xl border border-border bg-secondary/50 px-3.5 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  type="button"
                  disabled={testingChannel === "whatsapp"}
                  onClick={() => handleTestReminder("whatsapp")}
                  className="rounded-xl border border-border bg-secondary px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary/80 transition"
                >
                  {testingChannel === "whatsapp" ? "Sending..." : "Test"}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ── Preferences Section ── */}
        <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Clock className="h-5 w-5 text-primary" />
            Notification Timing
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-foreground" htmlFor="preferred-name">
                Preferred name for Nudg
              </label>
              <input
                id="preferred-name"
                type="text"
                maxLength={60}
                value={preferredName}
                onChange={(event) => setPreferredName(event.target.value)}
                placeholder="How should Nudg address you?"
                className="mt-1 w-full rounded-xl border border-border bg-secondary/50 px-3.5 py-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
                Nudg will use this name in AI conversations. Leave it blank to use your account name.
              </p>
            </div>
            <div>
              <label className="text-xs font-medium text-foreground">
                Time Display Format
              </label>
              <select
                value={timeFormat}
                onChange={(e) => setTimeFormat(e.target.value as "12h" | "24h")}
                className="form-select mt-1 w-full"
              >
                <option value="12h">12-hour · 3:00 PM</option>
                <option value="24h">24-hour · 15:00</option>
              </select>
              <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">Used across event forms, your calendar, chat, and notifications. Typed times are converted automatically.</p>
            </div>
            <div>
              <label className="text-xs font-medium text-foreground">
                Default Alert Lead Time
              </label>
              <select
                value={leadTime}
                onChange={(e) => setLeadTime(e.target.value)}
                className="form-select mt-1 w-full"
              >
                <option value="5">5 minutes before</option>
                <option value="15">15 minutes before (Recommended)</option>
                <option value="30">30 minutes before</option>
                <option value="60">1 hour before</option>
                <option value="1440">1 day before</option>
              </select>
            </div>

            <div className="sm:col-span-2 grid gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-secondary/30 px-3.5 py-3">
                <input type="checkbox" checked={followUpsEnabled} onChange={(event) => setFollowUpsEnabled(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-border accent-primary" />
                <span>
                  <span className="block text-xs font-medium text-foreground">Follow up until I respond</span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">After the reminder, Nudg checks in until you mark the event attended or cancelled: Telegram every 5 min, Discord every 15 min, email once.</span>
                </span>
              </label>
              <div className="rounded-xl border border-border bg-secondary/30 px-3.5 py-3">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input type="checkbox" checked={dailyDigestEnabled} onChange={(event) => setDailyDigestEnabled(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-border accent-primary" />
                  <span>
                    <span className="block text-xs font-medium text-foreground">Daily agenda digest</span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">One message each morning with today’s events, on your active channels.</span>
                  </span>
                </label>
                {dailyDigestEnabled && (
                  <select value={dailyDigestHour} onChange={(event) => setDailyDigestHour(event.target.value)} aria-label="Daily digest time" className="form-select mt-2 w-full">
                    {Array.from({ length: 24 }, (_, hour) => (
                      <option key={hour} value={String(hour)}>
                        Send at {timeFormat === "24h" ? `${String(hour).padStart(2, "0")}:00` : `${hour % 12 || 12}:00 ${hour < 12 ? "AM" : "PM"}`}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-foreground">
                Account Timezone
              </label>
              <label className="mt-2 flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-secondary/30 px-3.5 py-2.5">
                <input
                  type="checkbox"
                  checked={timezoneAuto}
                  onChange={(event) => setTimezoneAuto(event.target.checked)}
                  className="h-4 w-4 rounded border-border accent-primary"
                />
                <MapPin className="h-3.5 w-3.5 text-primary" />
                <span className="text-xs text-foreground">
                  Automatically use my location
                </span>
              </label>
              {timezoneAuto ? (
                <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
                  Detected timezone: <span className="font-medium text-foreground">{detectedTimezone}</span>
                </p>
              ) : (
                <select
                  value={timezone}
                  onChange={(event) => setTimezone(event.target.value)}
                  className="form-select mt-2 w-full"
                >
                  {timezoneOptions.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* ── Submit Button & Feedback ── */}
        <div className="flex items-center justify-between pt-2">
          {statusMsg ? (
            <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-500">
              <Check className="h-4 w-4" />
              {statusMsg}
            </span>
          ) : (
            <span />
          )}

          <button
            type="submit"
            disabled={saving || loading || !hasChanges}
            className="flex items-center gap-2 rounded-xl bg-primary px-6 py-2.5 text-xs font-semibold text-primary-foreground hover:opacity-90 transition disabled:opacity-50 shadow-md shadow-primary/20"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? "Saving..." : "Save Preferences"}</span>
          </button>
        </div>
      </form>

      <MemoryPanel />
    </div>
  );
}

/** Shows what the assistant remembers and lets the user remove any of it. */
function MemoryPanel() {
  const [facts, setFacts] = useState<string[] | null>(null);
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/memory", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load memory.");
      setFacts(data.facts ?? []);
      setSummary(data.summary ?? "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load memory.");
    }
  }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);

  async function forget(fact?: string) {
    if (!fact && !window.confirm("Forget everything Nudg remembers about you? Your calendar and chat history stay.")) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/memory${fact ? `?fact=${encodeURIComponent(fact)}` : ""}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update memory.");
      setFacts(data.facts ?? []);
      if (!fact) setSummary("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update memory.");
    } finally { setBusy(false); }
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2"><Brain className="h-5 w-5 text-primary" />What Nudg remembers</h2>
          <p className="mt-1 text-xs text-muted-foreground">Lasting facts the assistant picked up from your conversations, used to schedule more accurately.</p>
        </div>
        {(facts?.length || summary) ? <button type="button" disabled={busy} onClick={() => void forget()} className="shrink-0 rounded-lg px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50">Forget everything</button> : null}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {facts === null ? <p className="text-xs text-muted-foreground">Loading…</p>
        : facts.length === 0 && !summary ? <p className="rounded-xl bg-secondary/40 px-3.5 py-3 text-xs text-muted-foreground">Nothing yet. As you chat (for example “I work at Acme” or “gym is Mon/Wed”), Nudg will note facts here.</p>
        : <>
          {facts.length > 0 && <ul className="flex flex-wrap gap-2">{facts.map((fact) => (
            <li key={fact} className="flex items-center gap-1.5 rounded-full border border-border bg-secondary/40 py-1 pl-3 pr-1.5 text-xs">
              <span>{fact}</span>
              <button type="button" disabled={busy} aria-label={`Forget “${fact}”`} onClick={() => void forget(fact)} className="rounded-full p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"><X className="h-3 w-3" /></button>
            </li>
          ))}</ul>}
          {summary && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer font-medium text-foreground">Conversation summary</summary><p className="mt-2 whitespace-pre-wrap leading-5">{summary}</p></details>}
        </>}
    </section>
  );
}
