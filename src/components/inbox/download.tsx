import { useState } from "react";
import { Download as DownloadIcon, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { exportMessages, type ExportFormat } from "@/lib/export";

/** Download messages and their replies as CSV (one column per field) or JSON. The file never holds keys or secrets. */
export function Download({ inboxes }: { inboxes: { id: string; name: string }[] }) {
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [done, setDone] = useState<number | null>(null);
  const busy = done !== null;

  const run = async () => {
    setDone(0);
    try {
      const r = await exportMessages({ inboxes, format, onProgress: setDone });
      toast.success(`Downloaded ${r.count.toLocaleString()} ${r.count === 1 ? "message" : "messages"}`, { description: r.filename });
    } catch (e) { toast.error((e as Error).message); }
    finally { setDone(null); }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Select value={format} onValueChange={(v) => setFormat(v as ExportFormat)} disabled={busy}>
        <SelectTrigger className="w-44" aria-label="File format"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="csv">CSV (spreadsheet)</SelectItem>
          <SelectItem value="json">JSON</SelectItem>
        </SelectContent>
      </Select>
      <Button type="button" variant="outline" onClick={run} disabled={busy || inboxes.length === 0}>{busy ? <Loader2 className="animate-spin" /> : <DownloadIcon />} Download</Button>
      {busy && done > 0 && <span className="text-muted-foreground" role="status">{done.toLocaleString()} messages…</span>}
    </div>
  );
}
