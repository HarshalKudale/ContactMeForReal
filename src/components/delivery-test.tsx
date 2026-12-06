import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, Loader2, MailCheck, Send } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { api, ApiError, useApiMutation } from "@/lib/api";
import { SENDING_PAGE, SenderSetupRow } from "@/components/cloudflare-prereqs";

const HINTS: Record<string, string> = {
  E_RECIPIENT_PLAN_RESTRICTED: "This inbox isn't verified in Cloudflare yet.",
  E_RECIPIENT_NOT_ALLOWED: "Cloudflare won't deliver to this inbox. Verify it first.",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "This domain isn't set up for sending yet.",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "This domain isn't set up for sending yet.",
  E_EMAIL_SENDING_NOT_READY: "Still setting up. Try again in a few minutes.",
  E_RATE_LIMIT_EXCEEDED: "Too many tries. Wait a moment.",
  E_VALIDATION_ERROR: "Cloudflare didn't accept the sender address.",
};

const ROUTING = "https://dash.cloudflare.com/?to=/:account/email-service/routing";
/** Which Cloudflare page fixes which error. */
const FIX_LINK: Record<string, { href: string; label: string }> = {
  E_RECIPIENT_PLAN_RESTRICTED: { href: ROUTING, label: "Open Email Routing" },
  E_RECIPIENT_NOT_ALLOWED: { href: ROUTING, label: "Open Email Routing" },
  E_SENDER_DOMAIN_NOT_AVAILABLE: { href: SENDING_PAGE, label: "Open Email Sending" },
  E_SENDER_DOMAIN_NOT_CONFIGURED: { href: SENDING_PAGE, label: "Open Email Sending" },
  E_EMAIL_SENDING_NOT_READY: { href: SENDING_PAGE, label: "Open Email Sending" },
};

/** Errors fixed by onboarding the sender's domain, which the dashboard can do itself. */
const SENDER_ERRORS = new Set(["E_SENDER_DOMAIN_NOT_AVAILABLE", "E_SENDER_DOMAIN_NOT_CONFIGURED"]);

/**
 * Sends a 6-digit confirmation code to the receiver (from the mapping's sender) and waits for it to be
 * typed back. Reports the confirmed test id (or null when the addresses change / it is reset).
 */
export function DeliveryTest({ sender, receiver, onConfirmed }: { sender: string; receiver: string; onConfirmed: (testId: string | null) => void }) {
  const pair = `${sender}|${receiver}`;
  const [state, setState] = useState<{ pair: string; testId: string; confirmed: boolean } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [cooldown, setCooldown] = useState(0);

  const send = useApiMutation(() => api<{ test_id: string }>("/tests", { method: "POST", body: { sender_email: sender, receiver_email: receiver } }));
  const confirm = useApiMutation((v: { id: string; code: string }) => api(`/tests/${v.id}/confirm`, { method: "POST", body: { code: v.code } }));

  // Addresses changed after a test was sent → it no longer applies.
  useEffect(() => {
    if (state && state.pair !== pair) { setState(null); setCode(""); setError(null); onConfirmed(null); }
  }, [pair]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cooldown <= 0) return; const t = setTimeout(() => setCooldown((c) => c - 1), 1000); return () => clearTimeout(t); }, [cooldown]);

  const doSend = async () => {
    setError(null); setCode("");
    try {
      const r = await send.mutateAsync(undefined as never);
      setState({ pair, testId: r.test_id, confirmed: false });
      onConfirmed(null);
      setCooldown(30);
    } catch (e) {
      const ae = e as ApiError;
      setError({ code: ae.code, message: ae.message });
    }
  };

  const doConfirm = async (value: string) => {
    if (!state) return;
    setError(null);
    try {
      await confirm.mutateAsync({ id: state.testId, code: value });
      setState({ ...state, confirmed: true });
      onConfirmed(state.testId);
    } catch (e) {
      const ae = e as ApiError;
      setError({ code: ae.code, message: ae.message });
      setCode("");
    }
  };

  if (state?.confirmed) {
    return (
      <Alert className="border-emerald-500/40 bg-emerald-500/5">
        <CheckCircle2 className="text-emerald-500" />
        <AlertTitle>Works — {receiver} gets mail from {sender}</AlertTitle>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-muted/30 p-4 text-sm">
        <div className="flex items-center gap-2 font-mono text-[13px]"><span className="truncate">{sender}</span><ArrowRight className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{receiver}</span></div>
        <p className="mt-2 text-muted-foreground">We'll email a 6-digit code to the inbox.</p>
      </div>

      {error && (
        <Alert variant="destructive"><AlertTriangle /><AlertTitle>Couldn't send the test</AlertTitle>
          <AlertDescription>{HINTS[error.code] ?? error.message}
            {FIX_LINK[error.code] && !SENDER_ERRORS.has(error.code) && <a className="mt-2 flex w-fit items-center gap-1 font-medium underline underline-offset-2" href={FIX_LINK[error.code].href} target="_blank" rel="noreferrer">{FIX_LINK[error.code].label} <ExternalLink className="size-3" /></a>}
          </AlertDescription></Alert>
      )}
      {error && SENDER_ERRORS.has(error.code) && <SenderSetupRow domain={sender.split("@")[1] ?? ""} />}

      {!state ? (
        <Button onClick={doSend} disabled={send.isPending}>{send.isPending ? <Loader2 className="animate-spin" /> : <Send />} {error ? "Try again" : "Send test email"}</Button>
      ) : (
        <div className="space-y-3">
          <Alert><MailCheck /><AlertTitle>Code sent to {receiver}</AlertTitle><AlertDescription>Check spam too.</AlertDescription></Alert>
          <div className="flex flex-wrap items-center gap-3">
            <InputOTP maxLength={6} value={code} onChange={(v) => { setCode(v); if (v.length === 6) void doConfirm(v); }} disabled={confirm.isPending} autoFocus>
              <InputOTPGroup>{[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}</InputOTPGroup>
            </InputOTP>
            {confirm.isPending && <Loader2 className="size-4 animate-spin" />}
            <Button variant="ghost" size="sm" onClick={doSend} disabled={send.isPending || cooldown > 0}>{cooldown > 0 ? `Resend in ${cooldown}s` : "Send again"}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
