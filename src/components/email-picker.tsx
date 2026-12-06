import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronsUpDown, ExternalLink, Loader2, MailPlus, RefreshCw, ShieldCheck, Clock } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { api, useApiMutation, useDestinations } from "@/lib/api";
import { cn } from "@/lib/utils";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Picks the receiver from the account's verified destination addresses, and lets the user add a new one
 * (Cloudflare then emails a verification link). Falls back to a plain input if Cloudflare is not connected.
 */
export function EmailPicker({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const { data, isLoading, isFetching, error, refetch } = useDestinations();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const add = useApiMutation((email: string) => api<{ address: { email: string } }>("/cloudflare/destinations", { method: "POST", body: { email } }), [["destinations"]]);

  if (!isLoading && (!data?.configured || error)) {
    return (
      <div className="space-y-2">
        <Input id={id} type="email" placeholder="you@example.com" value={value} onChange={(e) => onChange(e.target.value.trim())} />
        <Alert>
          <ShieldCheck />
          <AlertTitle>{error ? "Couldn't load your verified addresses" : "Cloudflare isn't connected yet"}</AlertTitle>
          <AlertDescription>
            {error ? (error as Error).message : <><Link className="underline" to="/settings">Connect Cloudflare in Settings</Link> to pick from your verified addresses. Until then, enter the address by hand — it must already be verified in Email Routing → Destination addresses, or sending will fail.</>}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const addresses = data?.addresses ?? [];
  const selected = addresses.find((a) => a.email === value);

  const submitNew = async () => {
    const email = newEmail.trim().toLowerCase();
    if (!EMAIL.test(email)) return toast.error("Enter a valid email address");
    try {
      await add.mutateAsync(email);
      toast.success(`Verification email sent to ${email}`, { description: "Open it and click “Verify email address”, then press refresh." });
      setNewEmail("");
      await qc.invalidateQueries({ queryKey: ["destinations"] });
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} className="min-w-0 flex-1 shrink justify-between font-normal">
              <span className={cn("truncate", !value && "text-muted-foreground")}>{value || "Select a verified email…"}</span>
              <span className="flex items-center gap-2">
                {selected && !selected.verified ? <Badge variant="outline">pending</Badge> : null}
                {isLoading ? <Loader2 className="size-4 animate-spin" /> : <ChevronsUpDown className="size-4 opacity-50" />}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-72 p-0" align="start">
            <Command>
              <CommandInput placeholder="Search addresses…" />
              <CommandList>
                <CommandEmpty>No matching address. Add it below.</CommandEmpty>
                <CommandGroup heading="Your destination addresses">
                  {addresses.map((a) => (
                    <CommandItem key={a.id} value={a.email} disabled={!a.verified} onSelect={() => { onChange(a.email); setOpen(false); }}>
                      <Check className={cn("size-4", value === a.email ? "opacity-100" : "opacity-0")} />
                      <span className="flex-1 truncate">{a.email}</span>
                      {a.verified ? <ShieldCheck className="size-4 text-emerald-500" /> : <span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="size-3" />unverified</span>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        <Button type="button" variant="outline" size="icon" className="shrink-0" aria-label="Refresh addresses" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={cn(isFetching && "animate-spin")} />
        </Button>
      </div>

      <div className="flex gap-2">
        <Input type="email" placeholder="Add another address to verify…" value={newEmail} onChange={(e) => setNewEmail(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitNew(); } }} />
        <Button type="button" variant="secondary" onClick={submitNew} disabled={add.isPending || !newEmail}>
          {add.isPending ? <Loader2 className="animate-spin" /> : <MailPlus />} Add
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        New addresses receive a verification email from Cloudflare — click its link, then refresh this list.{" "}
        <a className="inline-flex items-center gap-0.5 underline underline-offset-2" href="https://dash.cloudflare.com/?to=/:account/email-service/routing" target="_blank" rel="noreferrer">
          Manage in Cloudflare <ExternalLink className="size-3" />
        </a>
      </p>
    </div>
  );
}
