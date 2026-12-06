import { useEffect, useState } from "react";
import { Clock, Loader2, MailPlus, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { api, useApiMutation, useDestinations } from "@/lib/api";
import { cn } from "@/lib/utils";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Pick the inbox from the account's verified addresses, or add a new one (Cloudflare emails it a link).
 * Falls back to a plain input if Cloudflare isn't connected.
 */
export function EmailPicker({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const { data, isLoading, isFetching, error, refetch } = useDestinations();
  const [newEmail, setNewEmail] = useState("");
  const add = useApiMutation((email: string) => api("/cloudflare/destinations", { method: "POST", body: { email } }), [["destinations"]]);
  const verified = (data?.addresses ?? []).filter((a) => a.verified);
  const pending = (data?.addresses ?? []).filter((a) => !a.verified);

  // One verified inbox → just use it.
  useEffect(() => {
    if (!value && verified.length === 1) onChange(verified[0].email);
  }, [verified.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading your inboxes…</div>;
  if (!data?.configured || error) {
    return (
      <div className="space-y-2">
        <Input id={id} type="email" placeholder="you@gmail.com" value={value} onChange={(e) => onChange(e.target.value.trim())} />
        {error && <p className="text-xs text-destructive">{(error as Error).message}</p>}
      </div>
    );
  }

  const send = async () => {
    const email = newEmail.trim().toLowerCase();
    if (!EMAIL.test(email)) return toast.error("Enter a valid email address");
    try {
      await add.mutateAsync(email);
      toast.success(`Link sent to ${email}`, { description: "Click it, then press “Check again”." });
      setNewEmail("");
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="space-y-3" id={id}>
      {verified.length > 0 && (
        <RadioGroup value={value} onValueChange={onChange} className="gap-2">
          {verified.map((a) => (
            <label key={a.id} htmlFor={`inbox-${a.id}`} className={cn("flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition-colors", value === a.email ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
              <RadioGroupItem value={a.email} id={`inbox-${a.id}`} />
              <span className="min-w-0 flex-1 truncate font-medium">{a.email}</span>
              <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400"><ShieldCheck className="size-3" />verified</Badge>
            </label>
          ))}
        </RadioGroup>
      )}
      {pending.map((a) => (
        <div key={a.id} className="flex items-center gap-3 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          <Clock className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{a.email}</span><span className="text-xs">Waiting for you to click the link</span>
        </div>
      ))}
      <div className="flex gap-2">
        <Input type="email" placeholder={verified.length ? "Add another inbox" : "you@gmail.com"} value={newEmail} onChange={(e) => setNewEmail(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void send(); } }} />
        <Button type="button" variant="secondary" onClick={send} disabled={add.isPending || !newEmail}>{add.isPending ? <Loader2 className="animate-spin" /> : <MailPlus />} Send link</Button>
        {(pending.length > 0 || verified.length === 0) && (
          <Button type="button" variant="outline" onClick={() => refetch()} disabled={isFetching}><RefreshCw className={cn(isFetching && "animate-spin")} /> Check again</Button>
        )}
      </div>
    </div>
  );
}
