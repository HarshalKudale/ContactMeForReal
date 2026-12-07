import { KeyRound } from "lucide-react";
import { AccountForm } from "@/components/account-form";

export default function Setup({ cloud }: { cloud: boolean }) {
  return (
    <AccountForm
      title={cloud ? "Create the owner account" : "Create your account"}
      description={
        <>
          {cloud ? "The owner runs this instance and invites everyone else. " : "This is the only account on your instance. "}
          Do it now: until then, the first person to open this page can claim it.
        </>
      }
      icon={<KeyRound className="size-5" />}
      submitLabel="Create account"
      creating
      endpoint="/api/auth/setup"
    />
  );
}
