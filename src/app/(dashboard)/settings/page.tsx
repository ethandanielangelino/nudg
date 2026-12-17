"use client";

import { useState, useEffect, useCallback, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Mail,
  Send,
  Gamepad2,
  MessageCircle,
  Check,
  MapPin,
  Brain,
  X,
  CircleAlert,
  BellRing,
  Sunrise,
  type LucideIcon,
} from "lucide-react";
import { useTimeFormat } from "@/components/time-format-provider";
import { cn } from "@/lib/utils";
import { EASE_OUT, PageHeader, Spinner, Switch } from "@/components/ui/primitives";

function Section({ title, description, children, id }: { title: string; description?: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10">
      <div>
        <h2 id={id} className="text-lg font-semibold">{title}</h2>
        {description && <p className="mt-1 text-[13.5px] leading-5 text-muted-foreground">{description}</p>}
      </div>
      <div className="min-w-0 space-y-3">{children}</div>
    </section>
  );
}

function ChannelCard({ icon: Icon, tone, name, blurb, active, onToggle, configured, testing, onTest, children }: {
  icon: LucideIcon;
  tone: string;
  name: string;
  blurb: string;
  active: boolean;
  onToggle: () => void;
  configured: boolean;
  testing: boolean;
  onTest: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn("surface overflow-hidden transition-[border-color,box-shadow]", active && "border-accent/35 shadow-raised")}>
      <div className="flex items-center gap-3.5 p-4 sm:p-5">
        <div className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", tone)}><Icon className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-sans text-[15px] font-semibold tracking-normal">{name}</h3>
            <span className={cn("chip", configured ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : "")}>
              <span className={cn("h-1.5 w-1.5 rounded-full", configured ? "bg-emerald-500" : "bg-muted-foreground/40")} />
              {configured ? "Set up" : "Not set up"}
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{blurb}</p>
        </div>
        <Switch checked={active} onChange={onToggle} label={`Send reminders by ${name}`} />
      </div>
      <div className="border-t border-border bg-background/40 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">{children}</div>
          <button type="button" disabled={testing} onClick={onTest} className="btn btn-secondary shrink-0">
            {testing ? <><Spinner />Sending…</> : <><BellRing className="h-4 w-4" />Send test</>}
          </button>
        </div>
      </div>
    </div>
  );
}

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
  const { timeFormat, setTimeFormat, setTimezone: setAccountTimezone } = useTimeFormat();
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
        // The rest of the app shows times in this zone, so switch it right away.
        setAccountTimezone(timezoneAuto ? detectedTimezone : timezone);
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

  const showBar = hasChanges || Boolean(statusMsg);

  return (
    <div className="mx-auto max-w-5xl space-y-10 px-5 pb-32 pt-6 md:px-10 md:pt-10">
      <PageHeader title="Settings" description="Choose where reminders reach you, when they arrive, and what the assistant remembers." />

      {loading && <div className="space-y-3">{[0, 1, 2].map((row) => <div key={row} className="skeleton h-28" />)}</div>}
      <AnimatePresence initial={false}>
        {formError && (
          <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} role="alert" className="overflow-hidden">
            <span className="flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/[0.06] px-4 py-3 text-[13.5px] text-destructive"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{formError}</span>
          </motion.p>
        )}
      </AnimatePresence>

      <form onSubmit={handleSaveSettings} className={cn("space-y-12", loading && "hidden")}>
        <Section id="channels-heading" title="Reminder channels" description="Turn on the places you already check. nudg sends each reminder to every channel that's on.">
          <ChannelCard icon={Send} tone="bg-sky-500/10 text-sky-600 dark:text-sky-400" name="Telegram" blurb="Instant alerts with buttons to confirm, snooze or mark attended." active={activeChannels.telegram} onToggle={() => toggleChannelActive("telegram")} configured={Boolean(configuredChannels.telegram || config.telegramChatId)} testing={testingChannel === "telegram"} onTest={() => handleTestReminder("telegram")}>
            <label className="sr-only" htmlFor="telegram-id">Telegram chat ID</label>
            <input id="telegram-id" type="text" inputMode="numeric" value={config.telegramChatId} onChange={(e) => setConfig({ ...config, telegramChatId: e.target.value })} placeholder="Your Telegram chat ID, like 123456789" className="field" />
            <p className="field-hint">Don&apos;t know your chat ID? Message the nudg bot and it replies with it. Once linked, you can also message the bot to schedule events and ask about your day.</p>
          </ChannelCard>

          <ChannelCard icon={Mail} tone="bg-blue-500/10 text-blue-600 dark:text-blue-400" name="Email" blurb="A reminder in your inbox, sent through Gmail." active={activeChannels.email} onToggle={() => toggleChannelActive("email")} configured={Boolean(configuredChannels.email || config.email)} testing={testingChannel === "email"} onTest={() => handleTestReminder("email")}>
            <label className="sr-only" htmlFor="email-address">Email address</label>
            <input id="email-address" type="email" value={config.email} onChange={(e) => setConfig({ ...config, email: e.target.value })} placeholder="you@example.com" className="field" />
          </ChannelCard>

          <ChannelCard icon={Gamepad2} tone="bg-indigo-500/10 text-indigo-600 dark:text-indigo-400" name="Discord" blurb="Posts to a text channel in a server you choose." active={activeChannels.discord} onToggle={() => toggleChannelActive("discord")} configured={Boolean(configuredChannels.discord)} testing={testingChannel === "discord"} onTest={() => handleTestReminder("discord")}>
            <label className="sr-only" htmlFor="discord-webhook">Discord webhook URL</label>
            <input id="discord-webhook" type="url" value={config.discordWebhook} onChange={(e) => setConfig({ ...config, discordWebhook: e.target.value })} placeholder={configuredChannels.discord ? "Saved securely. Paste a new URL to replace it." : "https://discord.com/api/webhooks/…"} className="field" />
            <details className="group mt-2.5 text-[13px] leading-5 text-muted-foreground">
              <summary className="w-fit cursor-pointer select-none list-none font-medium text-foreground hover:text-accent [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">How to get a webhook URL</span><span className="hidden group-open:inline">Hide setup steps</span>
              </summary>
              <div className="mt-3 rounded-xl border border-border bg-card p-4">
                <p>Discord reminders go to a server text channel through a webhook. They can&apos;t be sent as direct messages. For a private destination, make your own server with one channel. Anyone who can see that channel can read the reminders.</p>
                <ol className="mt-3 list-decimal space-y-2.5 pl-5 marker:font-semibold marker:text-accent">
                  <li><span className="font-medium text-foreground">Create a private server.</span> In Discord, choose <span className="font-medium">Add a Server (+)</span>, then <span className="font-medium">Create My Own</span>, then <span className="font-medium">For me and my friends</span>. Name it something like “My nudg Reminders” and keep it invite-only. <a href="https://support.discord.com/hc/en-us/articles/204849977-How-do-I-create-a-server" target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">Discord&apos;s server guide</a>.</li>
                  <li><span className="font-medium text-foreground">Create a text channel</span> named <code className="rounded bg-secondary px-1 py-0.5 text-[12px]">nudg-reminders</code>. If other people are in the server, make the channel private.</li>
                  <li><span className="font-medium text-foreground">Create a webhook.</span> Open <span className="font-medium">Server Settings, Integrations, Webhooks, New Webhook</span>. Pick <code className="rounded bg-secondary px-1 py-0.5 text-[12px]">#nudg-reminders</code> and choose <span className="font-medium">Copy Webhook URL</span>. <a href="https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks" target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">Discord&apos;s webhook guide</a>.</li>
                  <li><span className="font-medium text-foreground">Paste it above</span> and save your changes.</li>
                  <li><span className="font-medium text-foreground">Send a test.</span> When it arrives in the channel, leave Discord on.</li>
                </ol>
                <p className="mt-3 border-t border-border pt-3 text-[12.5px]">Treat the webhook URL like a password: anyone who has it can post to the channel. If it leaks, delete or regenerate it in Discord and paste the new one here.</p>
              </div>
            </details>
          </ChannelCard>

          <ChannelCard icon={MessageCircle} tone="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" name="WhatsApp" blurb="Messages through the WhatsApp Cloud API." active={activeChannels.whatsapp} onToggle={() => toggleChannelActive("whatsapp")} configured={Boolean(configuredChannels.whatsapp || config.whatsappPhone)} testing={testingChannel === "whatsapp"} onTest={() => handleTestReminder("whatsapp")}>
            <label className="sr-only" htmlFor="whatsapp-phone">WhatsApp phone number</label>
            <input id="whatsapp-phone" type="tel" value={config.whatsappPhone} onChange={(e) => setConfig({ ...config, whatsappPhone: e.target.value })} placeholder="+1 234 567 890, with country code" className="field" />
          </ChannelCard>
        </Section>

        <Section id="timing-heading" title="Timing" description="When reminders arrive, and whether nudg checks in afterwards.">
          <div className="surface divide-y divide-border">
            <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[14px] font-semibold">Default reminder</p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">Used for events that don&apos;t set their own.</p>
              </div>
              <select value={leadTime} onChange={(e) => setLeadTime(e.target.value)} className="form-select sm:w-60" aria-label="Default reminder time">
                <option value="5">5 minutes before</option>
                <option value="15">15 minutes before (recommended)</option>
                <option value="30">30 minutes before</option>
                <option value="60">1 hour before</option>
                <option value="1440">1 day before</option>
              </select>
            </div>
            <div className="flex items-start justify-between gap-4 p-5">
              <div>
                <p className="text-[14px] font-semibold">Follow up until I respond</p>
                <p className="mt-0.5 max-w-md text-[13px] leading-5 text-muted-foreground">After a reminder, nudg checks in until you mark the event attended or cancelled: Telegram every 5 minutes, Discord every 15, email once.</p>
              </div>
              <Switch checked={followUpsEnabled} onChange={setFollowUpsEnabled} label="Follow up until I respond" />
            </div>
            <div className="p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex gap-3">
                  <Sunrise className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                  <div>
                    <p className="text-[14px] font-semibold">Daily agenda</p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">One message each morning with the day&apos;s events, on your active channels.</p>
                  </div>
                </div>
                <Switch checked={dailyDigestEnabled} onChange={setDailyDigestEnabled} label="Daily agenda" />
              </div>
              <AnimatePresence initial={false}>
                {dailyDigestEnabled && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: EASE_OUT }} className="overflow-hidden">
                    <div className="flex items-center gap-3 pl-8 pt-3">
                      <label htmlFor="digest-hour" className="text-[13px] text-muted-foreground">Send at</label>
                      <select id="digest-hour" value={dailyDigestHour} onChange={(event) => setDailyDigestHour(event.target.value)} className="form-select w-36">
                        {Array.from({ length: 24 }, (_, hour) => (
                          <option key={hour} value={String(hour)}>
                            {timeFormat === "24h" ? `${String(hour).padStart(2, "0")}:00` : `${hour % 12 || 12}:00 ${hour < 12 ? "AM" : "PM"}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </Section>

        <Section id="profile-heading" title="You" description="How nudg addresses you and shows times.">
          <div className="surface divide-y divide-border">
            <div className="p-5">
              <label className="field-label" htmlFor="preferred-name">Name</label>
              <input id="preferred-name" type="text" maxLength={60} value={preferredName} onChange={(event) => setPreferredName(event.target.value)} placeholder="What should nudg call you?" className="field mt-1.5 sm:max-w-sm" />
              <p className="field-hint">Used in greetings and conversations. Leave blank to use your account name.</p>
            </div>
            <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[14px] font-semibold">Time format</p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">Used in the calendar, chat, and reminders.</p>
              </div>
              <div className="relative flex rounded-xl bg-secondary p-1" role="radiogroup" aria-label="Time format">
                {([["12h", "3:00 PM"], ["24h", "15:00"]] as const).map(([value, example]) => (
                  <button key={value} type="button" role="radio" aria-checked={timeFormat === value} onClick={() => setTimeFormat(value)} className={cn("relative z-10 h-8 rounded-lg px-4 text-[13px] font-semibold", timeFormat === value ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                    {timeFormat === value && <motion.span layoutId="time-format" transition={{ type: "spring", stiffness: 500, damping: 38 }} className="absolute inset-0 -z-10 rounded-lg bg-card shadow-soft" />}
                    <span className="tabular">{example}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex gap-3">
                  <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                  <div>
                    <p className="text-[14px] font-semibold">Use my current time zone</p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">{timezoneAuto ? <>Detected: <span className="font-medium text-foreground">{detectedTimezone}</span></> : "Pick a time zone below."}</p>
                  </div>
                </div>
                <Switch checked={timezoneAuto} onChange={setTimezoneAuto} label="Use my current time zone" />
              </div>
              <AnimatePresence initial={false}>
                {!timezoneAuto && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: EASE_OUT }} className="overflow-hidden">
                    <select value={timezone} onChange={(event) => setTimezone(event.target.value)} className="form-select ml-8 mt-3 w-[calc(100%-2rem)] sm:w-80" aria-label="Time zone">
                      {timezoneOptions.map((option) => (
                        <option key={option} value={option}>{option.replaceAll("_", " ")}</option>
                      ))}
                    </select>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </Section>

        {/* ── Save bar ── */}
        <AnimatePresence>
          {showBar && (
            <motion.div
              initial={{ y: 80, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 80, opacity: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 36 }}
              className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 md:left-[244px]"
            >
              <div className="flex w-full max-w-2xl items-center gap-3 rounded-2xl border border-border bg-card/95 py-2.5 pl-5 pr-2.5 shadow-float backdrop-blur" role="status">
                {hasChanges ? (
                  <p className="min-w-0 flex-1 text-[13.5px]">
                    <span className="font-semibold">Unsaved changes</span>
                    {formError ? <span className="block truncate text-[12.5px] text-destructive">{formError}</span> : missingDestinations.length > 0 && <span className="block truncate text-[12.5px] text-muted-foreground">Add a destination for {missingDestinations.join(", ")} so reminders can reach you.</span>}
                  </p>
                ) : (
                  <p className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px] font-medium text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4 shrink-0" />{statusMsg}</p>
                )}
                {hasChanges && (
                  <button type="submit" disabled={saving || loading || !hasChanges} className="btn btn-primary">
                    {saving ? <><Spinner />Saving…</> : "Save changes"}
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </form>

      {!loading && <MemoryPanel />}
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
    if (!fact && !window.confirm("Forget everything nudg remembers about you? Your calendar and chat history stay.")) return;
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
    <Section id="memory-heading" title="Memory" description="Lasting facts the assistant picked up from your chats. It uses them to schedule more accurately.">
      <div className="surface p-5">
        <div className="flex items-start justify-between gap-4">
          <p className="flex items-center gap-2 text-[14px] font-semibold"><Brain className="h-5 w-5 text-accent" />What nudg remembers</p>
          {(facts?.length || summary) ? <button type="button" disabled={busy} onClick={() => void forget()} className="btn btn-danger btn-sm shrink-0">Forget everything</button> : null}
        </div>
        {error && <p role="alert" className="mt-3 text-[13px] text-destructive">{error}</p>}
        <div className="mt-4">
          {facts === null ? <div className="flex gap-2">{[0, 1, 2].map((chip) => <div key={chip} className="skeleton h-8 w-32 rounded-full" />)}</div>
            : facts.length === 0 && !summary ? <p className="rounded-xl bg-secondary/60 px-4 py-3.5 text-[13px] text-muted-foreground">Nothing yet. As you chat, things like “I work at Acme” or “gym is Mon and Wed” will show up here.</p>
            : <>
              {facts.length > 0 && <ul className="flex flex-wrap gap-2">
                <AnimatePresence initial={false}>
                  {facts.map((fact) => (
                    <motion.li key={fact} layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.85 }} transition={{ duration: 0.18 }} className="flex items-center gap-1 rounded-full border border-border bg-background py-1 pl-3.5 pr-1 text-[13px]">
                      <span>{fact}</span>
                      <button type="button" disabled={busy} aria-label={`Forget “${fact}”`} title="Forget this" onClick={() => void forget(fact)} className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"><X className="h-3.5 w-3.5" /></button>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>}
              {summary && <details className="group mt-4 text-[13px] text-muted-foreground"><summary className="cursor-pointer list-none font-medium text-foreground hover:text-accent [&::-webkit-details-marker]:hidden"><span className="group-open:hidden">Show conversation summary</span><span className="hidden group-open:inline">Hide conversation summary</span></summary><p className="mt-2 whitespace-pre-wrap rounded-xl bg-secondary/50 p-4 leading-6">{summary}</p></details>}
            </>}
        </div>
      </div>
    </Section>
  );
}
