import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ThemeToggle } from "@/components/theme-toggle";
import { ApiError, request } from "@/lib/api";

const MIN = 12;

interface Props {
  title: string;
  description: ReactNode;
  icon: ReactNode;
  submitLabel: string;
  /** A new password (typed twice) rather than an existing one. */
  creating?: boolean;
  endpoint: string;
  /** Sent along with the email and password. */
  extra?: object;
}

/** The one email and password card behind sign-in, first-run setup and accepting an invite. */
export function AccountForm({ title, description, icon, submitLabel, creating, endpoint, extra }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating && password.length < MIN) return setError({ field: "password", message: `Use at least ${MIN} characters.` });
    if (creating && password !== confirm) return setError({ field: "confirm", message: "The passwords don't match." });
    setBusy(true); setError(null);
    try {
      await request(endpoint, { method: "POST", body: { ...extra, email, password } });
      window.location.assign("/"); // a full load, so nothing cached from an earlier account survives
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : undefined, message: (err as Error).message });
      setBusy(false);
    }
  };
  const bad = (f: string) => error?.field === f;

  return (
    <div className="relative grid min-h-svh place-items-center p-4">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <Card className="w-full max-w-sm">
        <form onSubmit={submit} noValidate>
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">{icon}</div>
            <CardTitle>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent className="mt-4">
            <FieldGroup>
              <Field data-invalid={bad("email")}>
                <FieldLabel htmlFor="email">Email</FieldLabel>
                <Input id="email" type="email" autoFocus autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={bad("email")} />
                {bad("email") ? <FieldError>{error!.message}</FieldError> : null}
              </Field>
              <Field data-invalid={bad("password")}>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <Input id="password" type="password" autoComplete={creating ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={bad("password")} />
                {bad("password") ? <FieldError>{error!.message}</FieldError> : creating ? <FieldDescription>At least {MIN} characters.</FieldDescription> : null}
              </Field>
              {creating && (
                <Field data-invalid={bad("confirm")}>
                  <FieldLabel htmlFor="confirm">Confirm password</FieldLabel>
                  <Input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={bad("confirm")} />
                  {bad("confirm") ? <FieldError>{error!.message}</FieldError> : null}
                </Field>
              )}
              {error && !error.field ? <FieldError>{error.message}</FieldError> : null}
            </FieldGroup>
          </CardContent>
          <CardFooter className="mt-4">
            <Button type="submit" className="w-full" disabled={busy || !email || !password || (creating && !confirm)}>{busy && <Loader2 className="animate-spin" />} {submitLabel}</Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
