import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, MailCheck, Send } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { api, ApiError, useApiMutation } from "@/lib/api";

const HINTS: Record<string, string> = {
  E_RECIPIENT_PLAN_RESTRICTED: "This receiver isn't a verified destination address yet. Open the verification email Cloudflare sent it (Email Routing → Destination addresses), click the link, then try again.",
  E_RECIPIENT_NOT_ALLOWED: "Cloudflare refused this receiver — verify it as a destination address, and make sure the sender domain is onboarded to Email Sending.",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "The sender domain isn't onboarded to Email Sending. Compute → Email Service → Email Sending → Onboard Domain.",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "The sender domain has no Email Sending configuration yet.",
  E_EMAIL_SENDING_NOT_READY: "Domain onboarding is still finishing (DNS can take a few minutes). Try again shortly.",
  E_RATE_LIMIT_EXCEEDED: "Cloudflare is rate limiting this zone. Wait a moment and retry.",
  E_VALIDATION_ERROR: "Cloudflare rejected the message as invalid — check the sender address.",
};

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
        <AlertTitle>Confirmed — {receiver} receives mail from {sender}</AlertTitle>
        <AlertDescription>The delivery path works end to end.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-muted/30 p-4 text-sm">
        <div className="flex items-center gap-2 font-mono text-[13px]"><span className="truncate">{sender}</span><ArrowRight className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{receiver}</span></div>
        <p className="mt-2 text-muted-foreground">We'll email a 6-digit code to the receiver. Enter it here to prove the sender domain, the verified receiver and Cloudflare Email Service all work together.</p>
      </div>

      {error && (
        <Alert variant="destructive"><AlertTriangle /><AlertTitle className="font-mono text-xs">{error.code}</AlertTitle>
          <AlertDescription>{HINTS[error.code] ?? error.message}{HINTS[error.code] && error.message ? <span className="mt-1 block text-xs opacity-80">{error.message}</span> : null}</AlertDescription></Alert>
      )}

      {!state ? (
        <Button onClick={doSend} disabled={send.isPending}>{send.isPending ? <Loader2 className="animate-spin" /> : <Send />} Send test email</Button>
      ) : (
        <div className="space-y-3">
          <Alert><MailCheck /><AlertTitle>Test email sent</AlertTitle><AlertDescription>Check the inbox of {receiver} (and spam). The code is valid for 15 minutes.</AlertDescription></Alert>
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
