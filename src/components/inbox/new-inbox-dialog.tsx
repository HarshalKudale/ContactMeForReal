import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { request, useApiMutation } from "@/lib/api";
import { QUEUE_KEYS } from "@/lib/queue";
import type { Inbox } from "@shared/types";

/** Just a name. Everything about connecting it lives in the inbox you land in. */
export function NewInboxDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">{open && <Form onCreated={onCreated} />}</DialogContent>
    </Dialog>
  );
}

function Form({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const create = useApiMutation((v: { name: string }) => request<{ inbox: Inbox }>("/api/inboxes", { method: "POST", body: v }), QUEUE_KEYS);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try { onCreated((await create.mutateAsync({ name })).inbox.id); } catch { /* shown below */ }
      }}
    >
      <DialogHeader><DialogTitle>New inbox</DialogTitle></DialogHeader>
      <Field>
        <FieldLabel htmlFor="queue-name">Name</FieldLabel>
        <Input id="queue-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Support triage" autoFocus maxLength={80} />
        {/* One slot of a fixed height, so an error can't make the dialog grow. */}
        <div className="h-10">
          {create.error ? <FieldError className="line-clamp-2">{create.error.message}</FieldError> : <FieldDescription>Agents refer to it by a short form of this name.</FieldDescription>}
        </div>
      </Field>
      <Button type="submit" className="w-full" disabled={!name.trim() || create.isPending}>{create.isPending && <Loader2 className="animate-spin" />}Create inbox</Button>
    </form>
  );
}
