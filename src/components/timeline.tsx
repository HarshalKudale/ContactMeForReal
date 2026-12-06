import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface TimelineStep { id: string; title: string; hint: string }

/** Vertical progress timeline: done steps are ticked, the current one is highlighted. */
export function Timeline({ steps, current }: { steps: readonly TimelineStep[]; current: number }) {
  return (
    <ol className="flex gap-3 md:block md:space-y-0">
      {steps.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s.id} className="relative flex flex-1 items-start gap-3 md:flex-none md:pb-8 md:last:pb-0" aria-current={active ? "step" : undefined}>
            {i < steps.length - 1 && <span className={cn("absolute left-[13px] top-7 hidden h-[calc(100%-1.75rem)] w-px md:block", done ? "bg-primary" : "bg-border")} />}
            <span className={cn("relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium",
              done && "border-primary bg-primary text-primary-foreground", active && "border-primary bg-background text-primary ring-4 ring-primary/15", !done && !active && "bg-background text-muted-foreground")}>
              {done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className="hidden min-w-0 md:block">
              <span className={cn("block text-sm font-medium leading-7", !done && !active && "text-muted-foreground")}>{s.title}</span>
              <span className="block text-xs text-muted-foreground">{s.hint}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
