import { Mail } from "lucide-react";
import { AccountForm } from "@/components/account-form";

export default function Login({ cloud }: { cloud: boolean }) {
  return (
    <AccountForm
      title="TicketBoard"
      description={cloud ? "Sign in. New here? Open the invite link you were sent." : "Sign in to your dashboard."}
      icon={<Mail className="size-5" />}
      submitLabel="Sign in"
      endpoint="/api/auth/login"
    />
  );
}
