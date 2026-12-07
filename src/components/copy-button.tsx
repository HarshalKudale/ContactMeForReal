import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CopyButton({ value, label, size = "icon-sm" }: { value: string; label?: string; size?: "icon-sm" | "sm" }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button" variant="ghost" size={size} aria-label={`Copy ${label ?? "value"}`}
      onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}
    >
      {done ? <Check className="text-emerald-500" /> : <Copy />}{label && size === "sm" ? (done ? "Copied" : label) : null}
    </Button>
  );
}

/** `wrap` for prose (a prompt); code keeps its lines and scrolls sideways. */
export function CodeBlock({ code, title, wrap }: { code: string; title?: string; wrap?: boolean }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/40">
      <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span>{title ?? "code"}</span>
        <CopyButton value={code} label="code" />
      </div>
      <pre className={cn("overflow-x-auto p-3 text-[13px] leading-relaxed", wrap && "break-words whitespace-pre-wrap")}><code>{code}</code></pre>
    </div>
  );
}
