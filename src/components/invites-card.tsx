import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/components/copy-button";
import { fmtTime, request, useApiMutation } from "@/lib/api";

interface Invite { id: string; email: string; expires_at: number }

/** Cloud mode: the owner is the only way in for anyone else. */
export function InvitesCard() {
  const { data } = useQuery<{ invites: Invite[] }>({ queryKey: ["invites"], queryFn: () => request("/api/auth/invites") });
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const create = useApiMutation((to: string) => request<{ invite: Invite; url: string }>("/api/auth/invites", { method: "POST", body: { email: to } }), [["invites"]]);
  const revoke = useApiMutation((id: string) => request(`/api/auth/invites/${id}`, { method: "DELETE" }), [["invites"]]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const out = await create.mutateAsync(email);
      setLink({ email: out.invite.email, url: out.url });
      setEmail("");
    } catch {
      /* shown under the field */
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Invites</CardTitle>
        <CardDescription>Only invited people can create an account. TicketBoard sends no email: copy the link and send it yourself. It works once and expires after 7 days.</CardDescription>
      </CardHeader>
      <CardContent className="max-w-xl space-y-4">
        <form onSubmit={submit} noValidate>
          <Field data-invalid={!!create.error}>
            <FieldLabel htmlFor="invite-email">Email to invite</FieldLabel>
            <div className="flex gap-2">
              <Input id="invite-email" type="email" autoComplete="off" value={email} onChange={(e) => { setEmail(e.target.value); create.reset(); }} aria-invalid={!!create.error} />
              <Button type="submit" variant="outline" disabled={!email || create.isPending}>{create.isPending && <Loader2 className="animate-spin" />} Create invite</Button>
            </div>
            {create.error ? <FieldError>{create.error.message}</FieldError> : null}
          </Field>
        </form>

        {link && (
          <div className="space-y-1 rounded-lg border bg-muted/40 p-3">
            <p className="text-sm">Invite link for <span className="font-medium">{link.email}</span>. It is shown only now.</p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate text-xs" data-testid="invite-link">{link.url}</code>
              <CopyButton value={link.url} />
            </div>
          </div>
        )}

        {!!data?.invites.length && (
          <ul className="divide-y rounded-lg border" aria-label="Pending invites">
            {data.invites.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{i.email}</span>
                <span className="text-xs text-muted-foreground">expires {fmtTime(i.expires_at)}</span>
                <Button
                  variant="ghost" size="sm"
                  onClick={async () => {
                    try { await revoke.mutateAsync(i.id); if (link?.email === i.email) setLink(null); } catch (err) { toast.error((err as Error).message); }
                  }}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
