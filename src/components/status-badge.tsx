import { Badge } from "@/components/ui/badge";
import type { MessageStatus } from "@shared/types";
import { cn } from "@/lib/utils";

const styles: Record<MessageStatus, string> = {
  sent: "border-transparent bg-[var(--chart-1)]/15 text-[var(--chart-1)]",
  failed: "border-transparent bg-[var(--chart-2)]/15 text-[var(--chart-2)]",
  filtered: "border-transparent bg-[var(--chart-3)]/20 text-[color-mix(in_oklch,var(--chart-3)_60%,var(--foreground))]",
  honeypot: "border-transparent bg-[var(--chart-4)]/15 text-[var(--chart-4)]",
};
const labels: Record<MessageStatus, string> = { sent: "Sent", failed: "Failed", filtered: "Filtered", honeypot: "Honeypot" };

export function StatusBadge({ status, className }: { status: MessageStatus; className?: string }) {
  return <Badge variant="outline" className={cn(styles[status], className)}>{labels[status]}</Badge>;
}

export const STATUS_COLORS: Record<MessageStatus, string> = {
  sent: "var(--chart-1)", failed: "var(--chart-2)", filtered: "var(--chart-3)", honeypot: "var(--chart-4)",
};
export const STATUS_LABELS = labels;
