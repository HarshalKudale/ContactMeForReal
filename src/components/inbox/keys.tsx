import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/copy-button";
import { ConfirmDialog, type Confirm } from "@/components/inbox/confirm-dialog";
import { request, useApiMutation } from "@/lib/api";

/** One value to copy: a key or an address. */
export function CopyLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
      <code className="min-w-0 flex-1 truncate text-[13px]" data-testid={`copy-${label}`}>{value}</code>
      <CopyButton value={value} label={label} />
    </div>
  );
}

export type KeyKind = "ingest" | "agent";
export const useKeys = (inboxId: string) =>
  useQuery<{ ingest_key: string | null; agent_key: string | null }>({ queryKey: ["inbox-keys", inboxId], queryFn: () => request(`/api/inboxes/${inboxId}/keys`) });

const KINDS: { which: KeyKind; label: string; can: string }[] = [
  { which: "ingest", label: "Ingest key", can: "Posts messages and nothing else. Safe in a web page or a webhook URL." },
  { which: "agent", label: "Agent key", can: "Reads, claims, replies and posts. Keep it private." },
];

export function InboxKeys({ inboxId }: { inboxId: string }) {
  const keys = useKeys(inboxId);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const rotate = useApiMutation((which: KeyKind) => request(`/api/inboxes/${inboxId}/rotate-key`, { method: "POST", body: { which } }), [["inbox-keys", inboxId]]);

  const replace = (which: KeyKind) =>
    setConfirm({
      title: `Replace the ${which} key?`,
      text: "The current key stops working immediately, so anything using it has to be updated.",
      action: "Replace key",
      run: () => rotate.mutate(which, { onSuccess: () => toast.success("New key created"), onError: (e) => toast.error(e.message) }),
    });

  if (keys.error) return <p className="text-destructive">{(keys.error as Error).message}</p>;
  return (
    <div className="min-w-0 space-y-6">
      {KINDS.map(({ which, label, can }) => {
        const value = keys.data?.[`${which}_key`];
        return (
          <div key={which} className="space-y-2">
            <h3 className="font-medium">{label}</h3>
            <p className="text-muted-foreground">{can}</p>
            {value ? <CopyLine label={label} value={value} /> : keys.data && <p>This key was made before keys could be looked up. Replace it to see it here.</p>}
            <Button type="button" variant="outline" size="sm" disabled={!keys.data} onClick={() => replace(which)}>Replace {which} key</Button>
          </div>
        );
      })}
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
