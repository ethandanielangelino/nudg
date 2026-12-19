# ⏰ nudg — AI-Powered Schedule & Multi-Channel Reminder Assistant

**nudg** is a modern personal assistant web app built with Next.js, Tailwind CSS, Supabase, and Google Gemini AI. It lets you manage your schedule, create events in natural language when in a hurry, check your future agenda with continuous conversation memory, and receive smart reminders via **WhatsApp**, **Telegram**, **Discord**, or **Email (Gmail)**.

---

## 🚀 Key Features

- **Landing Page**: Fully responsive with dark/light mode, smooth Framer Motion animations, interactive feature highlights, and clear onboarding.
- **AI Personal Assistant (`/chat`)**:
  - Speaks natural language to answer schedule inquiries.
  - Automatically parses requests like *"Coffee with Alex tomorrow at 3pm"* and inserts them directly into your calendar.
  - Retains persistent conversation memory stored in your database.
- **Interactive Calendar (`/calendar`)**:
  - Full-featured monthly and weekly grid.
  - Color-coded event tags, date navigation, and event inspection modals.
- **Quick Nudge Dashboard (`/dashboard`)**:
  - Today's agenda view with real-time status.
  - One-line AI schedule bar for instant event creation.
  - Upcoming 7-day timeline.
- **Multi-Channel Reminders (`/settings`)**:
  - ✉️ **Gmail (SMTP)**: 100% Free via standard Google App Password.
  - 💬 **Telegram Bot**: 100% Free instant alerts using Telegram Bot API.
  - 🎮 **Discord Webhook**: 100% Free instant server or direct channel notifications.
  - 📱 **WhatsApp (Meta Cloud API)**: Up to 1,000 free service conversations per month.
  - One-click **Test Notification** button on each channel to verify delivery.
- **Recurring events**: "Gym every Mon, Wed and Fri at 7am" or the Repeat option in the editor. Occurrences are written about 90 days ahead and extended automatically; delete one occurrence or "this & following".
- **Follow-ups until you respond**: after a reminder, nudg checks in until the event is marked attended or cancelled (Telegram every 5 min, Discord every 15 min, email once; can be turned off).
- **Two-way Telegram**: message the bot to schedule or ask about your day; drafts arrive with Confirm/Discard buttons, and reminders have Attended, Cancel and Snooze buttons.
- **Daily digest**: an optional morning agenda on your active channels at the hour you choose.
- **Attendance stats**: on-time rate and a 30-day follow-through breakdown on the dashboard.
- **Assistant memory**: the AI notes lasting facts about you and condenses long conversations; review or forget them in Settings.

---

## 🛠️ Tech Stack (100% Free Tier Compatible)

| Component | Technology | Cost / Free Tier |
|---|---|---|
| **Framework** | Next.js 16 (App Router, TypeScript) | Open Source / Free on Vercel |
| **Styling** | Tailwind CSS + Framer Motion + Lucide Icons | Open Source |
| **Database & Auth** | Supabase (PostgreSQL + Auth) | Free (500MB DB, 50,000 MAU) |
| **AI Brain** | Google Gemini API (`@google/genai`) | Free tier on Google AI Studio |
| **Email Reminders** | Nodemailer (Gmail SMTP) | Requires sender credentials |
| **Telegram Reminders**| Telegram Bot API | Requires a bot token |
| **Discord Reminders** | Discord Webhooks | Requires a webhook URL |
| **WhatsApp Reminders**| Meta Cloud API | Requires a business setup; Meta pricing and template rules apply |

---

## ⚡ Quick Start Setup

### 1. Database Setup (Supabase)
1. Go to [supabase.com](https://supabase.com) and create a free project.
2. In the Supabase dashboard, open the **SQL Editor**.
3. Run these files, in order:
   1. `supabase/migrations/20261215000000_baseline.sql`: the full schema.
   2. `supabase/migrations/20261215000100_recurrence_followups_digest.sql`: recurring events, follow-ups, daily digest, two-way Telegram and assistant memory.
   3. `supabase/migrations/20261218000000_reminder_skipped_status.sql`: marks reminders nudg deliberately did not send as "skipped" instead of "failed".

   All are safe to run more than once, and safe on a database that already ran the older hand-run files (now kept for reference in `supabase/legacy/`). With the Supabase CLI you can instead run `supabase db push`.
4. Go to **Project Settings -> API** to copy:
   - `Project URL`
   - `publishable key` (never use a `secret` key in browser config)

### 2. Configure Environment Variables
Copy `.env.local.example` to `.env.local`:
```bash
cp .env.local.example .env.local
```
Fill in the values:

```env
# 1. Supabase (Required for Auth & Data)
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key

# Server only. Use a newly rotated key; never use the exposed key from chat.
SUPABASE_SECRET_KEY=your-rotated-supabase-secret-key
CRON_SECRET=long-random-cron-secret
# Signs reminder links and Telegram buttons. Keep it separate from CRON_SECRET so
# rotating the cron secret does not break links already sent.
# Generate once with: openssl rand -base64 32
ACTION_SIGNING_SECRET=long-random-signing-secret
# Generate once with: openssl rand -base64 32
CHANNEL_CONFIG_ENCRYPTION_KEY=base64-encoded-32-byte-key

# 2. Google Gemini AI (Required for AI Assistant)
# Get a free key at https://aistudio.google.com/app/apikey
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.8-flash

# 3. Email Reminders (Free Gmail SMTP)
# Create an App Password at: https://myaccount.google.com/apppasswords
SMTP_EMAIL=your-email@gmail.com
SMTP_APP_PASSWORD=your-16-char-app-password

# 4. Telegram Reminders (Free)
# Create a bot via @BotFather on Telegram to get your token
TELEGRAM_BOT_TOKEN=your_telegram_bot_token

# 5. Discord Reminders
# Save a webhook URL per user from Settings; nudg encrypts it server-side.

# 6. WhatsApp Reminders (Meta Cloud API)
# Get credentials at: https://developers.facebook.com/
WHATSAPP_ACCESS_TOKEN=your_whatsapp_token
WHATSAPP_PHONE_NUMBER_ID=your_phone_number_id
WHATSAPP_API_VERSION=v27.0
# Optional approved template with three body placeholders: title, description, local time
WHATSAPP_TEMPLATE_NAME=
WHATSAPP_TEMPLATE_LANGUAGE=en_US

# 7. App URL
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Telegram buttons and two-way chat use a bot webhook. In production, set `NEXT_PUBLIC_APP_URL` to the public HTTPS URL for this app; nudg registers the webhook when you save Settings with Telegram on (and again when it sends a reminder). Telegram only accepts HTTPS, so in local development reminders fall back to link buttons and the bot cannot receive messages. Anyone who messages the bot before linking gets their chat ID back, ready to paste into Settings.

### 3. Run the Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) to see your app live!

Chat keeps a private per-user conversation history and rolling memory summary. Reminder messages include a signed event-management link. Email, Telegram, and Discord display a **Manage event** button; WhatsApp displays a clickable link, and an approved WhatsApp template can render it as a URL button by setting `WHATSAPP_TEMPLATE_MANAGE_BUTTON_INDEX` to the template button index. Set `NEXT_PUBLIC_APP_URL` to the deployed site URL for production links.

The reminder worker (`/api/cron/reminders`) also extends recurring events and sends daily digests, so it should run every minute.

Production reminder delivery runs through the Vercel Cron schedule in `vercel.json`. Add `CRON_SECRET`, `SUPABASE_SECRET_KEY`, and the same `CHANNEL_CONFIG_ENCRYPTION_KEY` to the deployment environment. Vercel Hobby cron jobs run at most once per day, so use `supabase/schedule-reminder-cron.sql` with Supabase Cron for minute-level reminders on Hobby. Local development uses the poller in `npm run dev` and requires `CRON_SECRET` and `SUPABASE_SECRET_KEY` in `.env.local`; keep that terminal process running for automatic reminders.

---

## 🧪 Checks

```bash
npm test           # unit tests (Vitest): dates, recurrence, follow-ups, signing, chat actions, digest, stats
npm run typecheck  # TypeScript
npm run lint       # ESLint
```

---

## 📂 Project Structure

```
nudg/
├── supabase/
│   ├── migrations/                # Schema, in order (idempotent)
│   ├── legacy/                    # The old hand-run SQL files, for reference
│   └── schedule-reminder-cron.sql # Optional Supabase Cron for minute-level reminders
├── tests/                         # Vitest unit tests
├── src/
│   ├── proxy.ts                   # Session refresh and route protection (Next 16 "proxy")
│   ├── app/
│   │   ├── (landing)/             # Marketing home page
│   │   ├── (auth)/                # Login, Signup, OAuth callback
│   │   ├── (dashboard)/           # dashboard, calendar, chat, settings
│   │   ├── event-action/          # Signed link page to mark an event attended/cancelled
│   │   └── api/
│   │       ├── chat/              # Assistant turns and confirmations
│   │       ├── events/            # Events CRUD, recurring series
│   │       ├── cron/reminders/    # Worker: reminders, follow-ups, series, digest
│   │       ├── telegram/webhook/  # Telegram buttons and two-way chat
│   │       ├── settings/ memory/ stats/ reminders/ event-actions/
│   └── lib/
│       ├── chat/                  # ai.ts (Gemini, JSON schema), actions, confirmations, memory, pipeline
│       ├── dates.ts               # Timezone-aware date parsing
│       ├── recurrence.ts series.ts# Repeat rules and their stored occurrences
│       ├── reminder-worker.ts     # Sending, retries, follow-ups, daily digest
│       ├── follow-ups.ts digest.ts stats.ts
│       ├── event-actions.ts signing.ts  # Signed links and Telegram buttons
│       ├── notifications.ts telegram.ts # Channel senders
│       └── supabase/              # Browser, server, admin and proxy clients
```
