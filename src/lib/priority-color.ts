export type EventPriority = "low" | "normal" | "high" | "urgent";

export const PRIORITY_COLORS: Record<EventPriority, string> = {
  low: "#94a3b8",
  normal: "#0ea5e9",
  high: "#f59e0b",
  urgent: "#f43f5e",
};

export function priorityColor(priority: string | null | undefined): string {
  if (priority === "low" || priority === "high" || priority === "urgent") {
    return PRIORITY_COLORS[priority];
  }
  return PRIORITY_COLORS.normal;
}
