"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { TimeFormat } from "@/lib/time-format";
import { deviceTimezone, isValidTimezone, toZoned, zonedNow } from "@/lib/zoned";

interface AccountTime {
  timeFormat: TimeFormat;
  setTimeFormat: (format: TimeFormat) => void;
  /** The account's time zone from Settings. Every time in the app is shown in it. */
  timezone: string;
  setTimezone: (timezone: string) => void;
  /** The device's own time zone, to point out when it differs. */
  deviceZone: string;
  /** True once the account settings have loaded (or failed to). */
  ready: boolean;
  /** An instant as a wall-clock Date in the account zone (see lib/zoned). */
  zoned: (value: string | Date | number) => Date;
  /** The current wall-clock time in the account zone. */
  now: () => Date;
}

const fallbackZone = "UTC";
const AccountTimeContext = createContext<AccountTime>({
  timeFormat: "12h",
  setTimeFormat: () => undefined,
  timezone: fallbackZone,
  setTimezone: () => undefined,
  deviceZone: fallbackZone,
  ready: false,
  zoned: (value) => toZoned(value, fallbackZone),
  now: () => zonedNow(fallbackZone),
});

export function TimeFormatProvider({ children }: { children: ReactNode }) {
  const [timeFormat, setTimeFormat] = useState<TimeFormat>("12h");
  const [deviceZone] = useState(() => (typeof window === "undefined" ? fallbackZone : deviceTimezone()));
  const [timezone, setTimezoneState] = useState(deviceZone);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch("/api/settings").then((response) => response.ok ? response.json() : null).then((data) => {
      if (!active) return;
      if (data?.timeFormat === "12h" || data?.timeFormat === "24h") setTimeFormat(data.timeFormat);
      // With "use my current time zone" on, Settings keeps the account in step with this device.
      const zone = data?.timezoneAuto === false && isValidTimezone(data?.timezone) ? data.timezone : deviceTimezone();
      setTimezoneState(zone);
    }).catch(() => undefined).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);

  const setTimezone = useCallback((zone: string) => { if (isValidTimezone(zone)) setTimezoneState(zone); }, []);
  const value = useMemo<AccountTime>(() => ({
    timeFormat,
    setTimeFormat,
    timezone,
    setTimezone,
    deviceZone,
    ready,
    zoned: (input) => toZoned(input, timezone),
    now: () => zonedNow(timezone),
  }), [timeFormat, timezone, setTimezone, deviceZone, ready]);

  return <AccountTimeContext.Provider value={value}>{children}</AccountTimeContext.Provider>;
}

/** Time format and time zone from the user's settings. */
export function useTimeFormat() {
  return useContext(AccountTimeContext);
}
