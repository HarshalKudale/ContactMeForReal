import { Link } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Section { value: string; title: string; hint?: string; icon: LucideIcon }

/** The list of a page's sections, down its left side. Which one is showing lives in the address, under `param`. */
export function SectionNav({ label, param, current, sections }: { label: string; param: string; current: string; sections: Section[] }) {
  return (
    <nav aria-label={label} className="grid grid-cols-2 content-start gap-1 md:grid-cols-1">
      {sections.map((s) => (
        <Link key={s.value} to={`?${param}=${s.value}`} replace aria-current={current === s.value ? "page" : undefined}
          className={cn("flex items-start gap-3 rounded-lg border border-transparent px-3 py-1.5 outline-none hover:bg-muted/50 focus-visible:border-ring", current === s.value && "border-border bg-muted")}>
          <s.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <span className="block text-sm font-medium">{s.title}</span>
            {s.hint && <span className="hidden text-xs text-muted-foreground md:block">{s.hint}</span>}
          </span>
        </Link>
      ))}
    </nav>
  );
}
