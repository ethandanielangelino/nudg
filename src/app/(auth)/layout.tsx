"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowLeft, Check, Clock3, Send } from "lucide-react";
import type { ReactNode } from "react";
import { EASE_OUT, Wordmark } from "@/components/ui/primitives";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-primary text-primary-foreground lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="bg-grid pointer-events-none absolute inset-0 opacity-40 [--grid-pattern:rgb(127_127_127/0.18)]" />
        <Link href="/" className="relative w-fit"><Wordmark className="text-[28px]" /></Link>

        <div className="relative">
          <h2 className="max-w-md text-[40px] font-semibold leading-[1.05]">Plans in. Reminders out. Nothing slips.</h2>
          <p className="mt-4 max-w-sm text-[15px] leading-6 opacity-70">Tell Nudg what&apos;s coming up. It puts it on your calendar and nudges you where you already are.</p>

          {/* A reminder arriving: the product in one moment. */}
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: 0.5, type: "spring", stiffness: 260, damping: 24 }}
            className="mt-10 w-full max-w-sm rounded-2xl bg-background p-4 text-foreground shadow-float"
          >
            <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <span className="grid h-5 w-5 place-items-center rounded-md bg-sky-500/15 text-sky-600"><Send className="h-3 w-3" /></span>
              Telegram · now
            </div>
            <p className="mt-2.5 text-[14px] font-semibold">Dentist at Smile Clinic in 30 minutes</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />Today, 3:00 – 4:00 PM</p>
            <div className="mt-3.5 grid grid-cols-2 gap-2">
              <motion.span
                initial={{ backgroundColor: "var(--secondary)" }}
                animate={{ backgroundColor: ["var(--secondary)", "var(--secondary)", "color-mix(in srgb, var(--success) 18%, var(--card))"] }}
                transition={{ delay: 1.6, duration: 0.6, times: [0, 0.5, 1], ease: EASE_OUT }}
                className="flex h-8 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-semibold"
              >
                <Check className="h-3.5 w-3.5" />Attended
              </motion.span>
              <span className="flex h-8 items-center justify-center rounded-lg bg-secondary text-[12.5px] font-semibold">Snooze</span>
            </div>
          </motion.div>
        </div>

        <p className="relative text-[13px] opacity-60">Works with Telegram, Discord, email and WhatsApp.</p>
      </aside>

      {/* Form */}
      <main className="relative flex flex-col bg-grid">
        <div className="flex h-16 items-center justify-between px-5 sm:px-8">
          <Link href="/" className="btn btn-ghost btn-sm -ml-2"><ArrowLeft className="h-4 w-4" />Home</Link>
          <Link href="/" className="lg:hidden"><Wordmark className="text-xl" /></Link>
        </div>
        <div className="flex flex-1 items-center justify-center px-5 pb-16 pt-4 sm:px-8">
          <div className="w-full max-w-[400px]">{children}</div>
        </div>
      </main>
    </div>
  );
}
