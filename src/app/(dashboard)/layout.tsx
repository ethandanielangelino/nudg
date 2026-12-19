"use client";

import { useState, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  LayoutDashboard,
  CalendarDays,
  MessageSquare,
  Settings,
  LogOut,
  Sun,
  Moon,
  Menu,
  X,
  User,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { TimeFormatProvider } from "@/components/time-format-provider";
import { EASE_OUT, Wordmark } from "@/components/ui/primitives";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/chat", label: "Assistant", icon: MessageSquare },
  { href: "/settings", label: "Settings", icon: Settings },
];

function ThemeButton({ className }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      onClick={toggleTheme}
      className={cn("btn btn-ghost btn-icon relative overflow-hidden", className)}
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      title={theme === "dark" ? "Light theme" : "Dark theme"}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={theme}
          initial={{ y: 10, opacity: 0, rotate: -40 }}
          animate={{ y: 0, opacity: 1, rotate: 0 }}
          exit={{ y: -10, opacity: 0, rotate: 40 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
          className="grid place-items-center"
        >
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

function NavLinks({ pathname, onNavigate, layoutId }: { pathname: string; onNavigate?: () => void; layoutId: string }) {
  return (
    <nav className="space-y-0.5" aria-label="Main">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative flex h-10 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: "spring", stiffness: 500, damping: 38 }}
                className="absolute inset-0 rounded-xl border border-border bg-background shadow-soft"
              >
                <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent" />
              </motion.span>
            )}
            {!active && <span className="absolute inset-0 rounded-xl bg-secondary opacity-0 transition-opacity group-hover:opacity-60" />}
            <Icon className={cn("relative h-[17px] w-[17px]", active ? "text-accent" : "")} strokeWidth={active ? 2.2 : 1.9} />
            <span className="relative">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const supabase = createClient();

  useEffect(() => {
    async function loadUser() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        setUserEmail(user.email || null);
        const fallbackName = user.user_metadata?.full_name || user.email?.split("@")[0] || "User";
        try {
          const response = await fetch("/api/settings", { cache: "no-store" });
          const settings = await response.json();
          setUserName(
            response.ok && typeof settings.preferredName === "string" && settings.preferredName.trim()
              ? settings.preferredName.trim()
              : fallbackName
          );
        } catch {
          setUserName(fallbackName);
        }
      }
    }
    loadUser();

    const handlePreferredName = (event: Event) => {
      const customEvent = event as CustomEvent<string>;
      if (typeof customEvent.detail === "string" && customEvent.detail.trim()) {
        setUserName(customEvent.detail.trim());
      }
    };
    window.addEventListener("nudg:preferred-name", handlePreferredName);
    return () => {
      window.removeEventListener("nudg:preferred-name", handlePreferredName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push("/");
  }

  const initial = userName ? userName.charAt(0).toUpperCase() : null;

  return (
    <TimeFormatProvider>
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {/* ── Desktop sidebar ── */}
      <aside className="hidden w-[244px] shrink-0 flex-col border-r border-border bg-card/60 md:flex">
        <div className="flex h-16 items-center justify-between pl-6 pr-3">
          <Link href="/dashboard" aria-label="nudg overview">
            <Wordmark className="text-[22px]" />
          </Link>
          <ThemeButton />
        </div>

        <div className="flex-1 px-3 pt-4">
          <NavLinks pathname={pathname} layoutId="nav-active-desktop" />
        </div>

        <div className="p-3">
          <div className="group flex items-center gap-3 rounded-2xl border border-border bg-background/70 p-2.5">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent font-display text-sm font-bold text-accent-foreground">
              {initial ?? <User className="h-4 w-4" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-foreground">{userName || "Your account"}</p>
              <p className="truncate text-[11.5px] text-muted-foreground">{userEmail || "Loading…"}</p>
            </div>
            <button onClick={handleSignOut} className="btn btn-ghost btn-icon h-8 w-8 hover:!text-destructive" aria-label="Sign out" title="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* ── Mobile drawer ── */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 z-40 bg-[rgb(11_16_29/0.5)] backdrop-blur-[3px] md:hidden"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className="fixed inset-y-0 left-0 z-50 flex w-[84vw] max-w-[300px] flex-col border-r border-border bg-card shadow-float md:hidden"
              aria-label="Menu"
            >
              <div className="flex h-14 items-center justify-between pl-5 pr-2">
                <Wordmark className="text-xl" />
                <button onClick={() => setMobileOpen(false)} className="btn btn-ghost btn-icon" aria-label="Close menu">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 px-3 pt-3">
                <NavLinks pathname={pathname} onNavigate={() => setMobileOpen(false)} layoutId="nav-active-mobile" />
              </div>
              <div className="border-t border-border p-3">
                <div className="flex items-center gap-3 px-2 pb-3">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent font-display text-sm font-bold text-accent-foreground">
                    {initial ?? <User className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold">{userName || "Your account"}</p>
                    <p className="truncate text-[11.5px] text-muted-foreground">{userEmail}</p>
                  </div>
                </div>
                <button onClick={handleSignOut} className="btn btn-danger w-full justify-start">
                  <LogOut className="h-4 w-4" /> Sign out
                </button>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* ── Main ── */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card/80 px-2 backdrop-blur md:hidden">
          <button onClick={() => setMobileOpen(true)} className="btn btn-ghost btn-icon" aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <Link href="/dashboard" aria-label="nudg overview"><Wordmark className="text-lg" /></Link>
          <ThemeButton />
        </header>

        <main className="flex-1 overflow-y-auto">
          <motion.div
            key={pathname}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.25, ease: EASE_OUT }}
            className="min-h-full"
          >
            {children}
          </motion.div>
        </main>
      </div>
    </div>
    </TimeFormatProvider>
  );
}
