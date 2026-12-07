import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CopyButton } from "@/components/copy-button";
import { cn } from "@/lib/utils";

/**
 * A snippet that never adds a scrollbar: when it doesn't all fit it is cut off with a fade, and the whole of it opens in a
 * panel on the right. Copy always copies the whole of it. It is as tall as its text, giving up room on a short screen;
 * `preview` is for long text that is read in the panel anyway, so only its start is shown.
 * Give several `sources` to switch between them in one box. Its parent should be a flex column.
 */
export function CodeBlock({ sources, preview }: { sources: { label: string; code: string }[]; preview?: boolean }) {
  const [label, setLabel] = useState(sources[0].label);
  const { code } = sources.find((s) => s.label === label) ?? sources[0];
  const pre = useRef<HTMLPreElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = pre.current!;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [code]);

  const text = "text-[13px] leading-relaxed break-words whitespace-pre-wrap [overflow-wrap:anywhere]";
  return (
    <div data-slot="code-block" className={cn("flex max-h-72 min-h-28 flex-col overflow-hidden rounded-lg border bg-muted/40", !preview && "md:max-h-none")}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b py-1 pr-1.5 pl-3 text-xs text-muted-foreground">
        {sources.length > 1 ? (
          <Tabs value={label} onValueChange={setLabel} className="-ml-2">
            <TabsList>{sources.map((s) => <TabsTrigger key={s.label} value={s.label} className="text-xs">{s.label}</TabsTrigger>)}</TabsList>
          </Tabs>
        ) : <span>{label}</span>}
        <CopyButton value={code} label="code" text />
      </div>
      <div className="relative flex min-h-0 flex-col">
        <pre ref={pre} className={`min-h-0 overflow-hidden p-3 ${text}`}><code>{code}</code></pre>
        {clipped && (
          <div className="absolute inset-x-0 bottom-0 flex justify-center bg-linear-to-t from-background via-background/90 to-transparent pt-8 pb-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>View all</Button>
          </div>
        )}
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetHeader className="flex-row items-center justify-between gap-3 border-b pr-14">
            <SheetTitle>{label}</SheetTitle>
            <SheetDescription className="sr-only">The whole snippet</SheetDescription>
            <CopyButton value={code} label="all" text />
          </SheetHeader>
          <pre className={`min-h-0 flex-1 overflow-y-auto p-4 ${text}`}><code>{code}</code></pre>
        </SheetContent>
      </Sheet>
    </div>
  );
}
