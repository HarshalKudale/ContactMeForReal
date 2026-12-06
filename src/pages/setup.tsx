import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ThemeToggle } from "@/components/theme-toggle";
import { ApiError, api } from "@/lib/api";

const MIN = 12;

/** The Worker's Logs tab in the Cloudflare dashboard; the Worker name is the first label of a workers.dev hostname. */
const logsLink = () =>
  `https://dash.cloudflare.com/?to=/:account/workers/services/view/${encodeURIComponent(location.hostname.split(".")[0])}/production/logs`;

export default function Setup() {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < MIN) return setError({ field: "password", message: `Use at least ${MIN} characters.` });
    if (password !== confirm) return setError({ field: "confirm", message: "The passwords don't match." });
    setBusy(true); setError(null);
    try {
      await api("/setup", { method: "POST", body: { code, password } });
      await qc.invalidateQueries({ queryKey: ["session"] });
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : undefined, message: (err as Error).message });
    } finally { setBusy(false); }
  };
  const bad = (f: string) => error?.field === f;

  return (
    <div className="relative grid min-h-svh place-items-center p-4">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <Card className="w-full max-w-md">
        <form onSubmit={submit}>
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground"><KeyRound className="size-5" /></div>
            <CardTitle>Set up your dashboard</CardTitle>
            <CardDescription>Choose the password you'll use to sign in. This page is public until you do, so it asks for a setup code that only you can read.</CardDescription>
          </CardHeader>
          <CardContent className="mt-4">
            <FieldGroup>
              <Field data-invalid={bad("code")}>
                <FieldLabel htmlFor="code">Setup code</FieldLabel>
                <Input id="code" autoFocus autoComplete="off" spellCheck={false} placeholder="XXXXX-XXXXX" className="font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={bad("code")} />
                {bad("code") ? <FieldError>{error!.message}</FieldError> : (
                  <FieldDescription>
                    Open your Worker's <a className="inline-flex items-center gap-1 underline underline-offset-2" href={logsLink()} target="_blank" rel="noreferrer">Logs <ExternalLink className="size-3" /></a> and
                    copy the line that says “setup code”. If it isn't there yet, reload this page and check again. Running locally? It's in your terminal.
                  </FieldDescription>
                )}
              </Field>
              <Field data-invalid={bad("password")}>
                <FieldLabel htmlFor="password">New password</FieldLabel>
                <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={bad("password")} />
                {bad("password") ? <FieldError>{error!.message}</FieldError> : <FieldDescription>At least {MIN} characters.</FieldDescription>}
              </Field>
              <Field data-invalid={bad("confirm")}>
                <FieldLabel htmlFor="confirm">Confirm password</FieldLabel>
                <Input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={bad("confirm")} />
                {bad("confirm") ? <FieldError>{error!.message}</FieldError> : null}
              </Field>
              {error && !error.field ? <FieldError>{error.message}</FieldError> : null}
            </FieldGroup>
          </CardContent>
          <CardFooter className="mt-4">
            <Button type="submit" className="w-full" disabled={busy || !code || !password || !confirm}>{busy ? <Loader2 className="animate-spin" /> : <KeyRound />} Set password and continue</Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
