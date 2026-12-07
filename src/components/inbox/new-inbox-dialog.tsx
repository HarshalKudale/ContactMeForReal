import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SecretLine, Snippets } from "@/components/inbox/connect";
import { request, useApiMutation } from "@/lib/api";
import { QUEUE_KEYS } from "@/lib/queue";
import type { Inbox } from "@shared/types";

interface Created { inbox: Inbox; ingest_key: string; agent_key: string }

export function NewInboxDialog({ open, onClose, onOpenInbox }: { open: boolean; onClose: () => void; onOpenInbox: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85svh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-xl"
        // The keys can't be shown again, so a stray click outside mustn't throw them away.
        onInteractOutside={(e) => e.preventDefault()}>
        {open && <Form onOpenInbox={onOpenInbox} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ onOpenInbox }: { onOpenInbox: (id: string) => void }) {
  const [name, setName] = useState("");
  const [created, setCreated] = useState<Created | null>(null);
  const create = useApiMutation((v: { name: string }) => request<Created>("/api/inboxes", { method: "POST", body: v }), QUEUE_KEYS);

  if (created) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{created.inbox.name} is ready</DialogTitle>
          <DialogDescription>Copy the keys now. They are only shown this once.</DialogDescription>
        </DialogHeader>
        <SecretLine label="Ingest key" value={created.ingest_key} />
        <SecretLine label="Agent key" value={created.agent_key} />
        <Snippets inboxId={created.inbox.id} honeypot={created.inbox.honeypot_field} ingestKey={created.ingest_key} agentKey={created.agent_key} />
        <Button onClick={() => onOpenInbox(created.inbox.id)}>Open inbox</Button>
      </>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try { setCreated(await create.mutateAsync({ name })); } catch { /* shown below */ }
      }}
    >
      <DialogHeader>
        <DialogTitle>New inbox</DialogTitle>
        <DialogDescription>Forms, scripts and webhooks post to it. You and your agents work through what arrives.</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="queue-name">Name</FieldLabel>
        <Input id="queue-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Support triage" autoFocus maxLength={80} />
        <FieldDescription>Agents refer to it by a short form of this name.</FieldDescription>
        {create.error && <FieldError>{create.error.message}</FieldError>}
      </Field>
      <Button type="submit" className="w-full" disabled={!name.trim() || create.isPending}>{create.isPending && <Loader2 className="animate-spin" />}Create inbox</Button>
    </form>
  );
}
