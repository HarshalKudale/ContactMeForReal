import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

/** `label` says what is copied, for screen readers; `text` also writes "Copy" on the button. */
export function CopyButton({ value, label, text }: { value: string; label?: string; text?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button" variant={text ? "outline" : "ghost"} size={text ? "sm" : "icon-sm"} aria-label={`Copy ${label ?? "value"}`}
      onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}
    >
      {done ? <Check className="text-emerald-500" /> : <Copy />}{text && (done ? "Copied" : "Copy")}
    </Button>
  );
}
