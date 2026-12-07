import { useState } from "react";
import { useLocation } from "react-router-dom";
import { UserPlus } from "lucide-react";
import { AccountForm } from "@/components/account-form";
import { Button } from "@/components/ui/button";
import { request } from "@/lib/api";

/** Where an invite link lands. The token is in the fragment, so it never reaches a server log. */
export default function Signup() {
  const [invite] = useState(useLocation().hash.slice(1));
  return (
    <AccountForm
      title="Accept your invite"
      description={invite ? "Use the email address the invite was made for." : "This link is missing its invite code. Copy the whole link you were sent."}
      icon={<UserPlus className="size-5" />}
      submitLabel="Create account"
      creating
      endpoint="/api/auth/register"
      extra={{ invite }}
    />
  );
}

/** An invite link opened while someone is already signed in here (often the owner trying it out). */
export function SignedInAlready({ email }: { email?: string }) {
  const signOut = async () => {
    await request("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    window.location.reload(); // the address keeps the invite, so the sign-up form comes up
  };
  return (
    <div className="grid min-h-svh place-items-center p-6 text-center">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">You're signed in{email ? ` as ${email}` : ""}. Sign out to use this invite.</p>
        <Button onClick={signOut}>Sign out and continue</Button>
      </div>
    </div>
  );
}
