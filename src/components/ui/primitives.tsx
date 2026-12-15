"use client";

import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const noSubscribe = () => () => {};
/**
 * False during server rendering and hydration, true afterwards. Use it for
 * anything based on the current time: the server runs in UTC, the user may not.
 */
export function useHydrated() {
  return useSyncExternalStore(noSubscribe, () => true, () => false);
}

/** The nudg. wordmark. The dot is the product's one signal colour. */
export function Wordmark({ className, pulse = false }: { className?: string; pulse?: boolean }) {
  return (
    <span className={cn("inline-flex items-baseline font-display font-bold tracking-[-0.045em]", className)}>
      nudg
      <span className={cn("ml-[0.06em] inline-block h-[0.2em] w-[0.2em] translate-y-[-0.02em] rounded-full bg-accent", pulse && "signal-dot")} />
    </span>
  );
}

/** Compact square mark for avatars: an "n" with the signal dot. */
export function BrandMark({ className, pulse = false }: { className?: string; pulse?: boolean }) {
  return (
    <span aria-hidden="true" className={cn("relative grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary font-display text-[15px] font-bold leading-none text-primary-foreground", className)}>
      <span className="-mt-[2px]">n</span>
      <span className={cn("absolute right-[22%] top-[24%] h-[18%] w-[18%] rounded-full bg-accent", pulse && "signal-dot")} />
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden="true" className={cn("h-4 w-4 animate-spin", className)} />;
}

export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)} aria-hidden="true">
      {[0, 1, 2].map((dot) => (
        <span key={dot} className="h-1.5 w-1.5 rounded-full bg-current" style={{ animation: `typing 1.1s ${dot * 0.15}s infinite ease-in-out` }} />
      ))}
    </span>
  );
}

export function PageHeader({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <motion.header
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: EASE_OUT }}
      className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-tight text-foreground sm:text-[32px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-xl text-sm text-muted-foreground">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </motion.header>
  );
}

export function Switch({ checked, onChange, label, disabled, size = "md" }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean; size?: "sm" | "md" }) {
  const small = size === "sm";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50",
        small ? "h-5 w-9" : "h-6 w-11",
        checked ? "border-accent bg-accent" : "border-input bg-secondary"
      )}
    >
      <motion.span
        layout
        transition={{ type: "spring", stiffness: 600, damping: 34 }}
        className={cn("block rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.25)]", small ? "h-3.5 w-3.5" : "h-[18px] w-[18px]")}
        style={{ marginLeft: checked ? (small ? 18 : 22) : 2 }}
      />
    </button>
  );
}

/** Accessible animated dialog: Escape and the backdrop close it, focus moves inside. */
export function Modal({ open, onClose, title, description, children, footer, size = "md", labelledBy }: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "md" | "lg";
  labelledBy?: string;
}) {
  const generatedId = useId();
  const titleId = labelledBy ?? `${generatedId}-title`;
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", onKey);
    const frame = requestAnimationFrame(() => {
      if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus();
    });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(frame);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <motion.button
            type="button"
            aria-label="Close dialog"
            tabIndex={-1}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 cursor-default bg-[rgb(17_18_16/0.5)] backdrop-blur-[3px]"
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            tabIndex={-1}
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98, transition: { duration: 0.16 } }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className={cn(
              "relative z-10 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[24px] border border-border bg-card shadow-float outline-none sm:rounded-[24px]",
              size === "lg" ? "sm:max-w-2xl" : "sm:max-w-lg"
            )}
          >
            {title && (
              <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-6">
                <div className="min-w-0">
                  <h2 id={titleId} className="text-xl font-semibold leading-snug">{title}</h2>
                  {description && <div className="mt-1 text-sm text-muted-foreground">{description}</div>}
                </div>
                <button type="button" onClick={onClose} aria-label="Close" className="btn btn-ghost btn-icon -mr-2 -mt-1 shrink-0">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">{children}</div>
            {footer && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background/50 px-6 py-4">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/** A status line that animates in and out when its message changes. */
export function InlineStatus({ message, tone = "neutral", children }: { message: string | null; tone?: "neutral" | "success" | "error"; children?: ReactNode }) {
  return (
    <AnimatePresence initial={false} mode="wait">
      {message && (
        <motion.p
          key={message}
          role={tone === "error" ? "alert" : "status"}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className={cn(
            "overflow-hidden text-[13px]",
            tone === "success" && "text-emerald-700 dark:text-emerald-400",
            tone === "error" && "text-destructive",
            tone === "neutral" && "text-muted-foreground"
          )}
        >
          <span className="block pt-2">{message}{children}</span>
        </motion.p>
      )}
    </AnimatePresence>
  );
}
