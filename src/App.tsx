import { Navigate, Route, Routes } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useSession } from "@/lib/api";
import { AppShell } from "@/components/app-shell";
import Login from "@/pages/login";
import Setup from "@/pages/setup";
import Signup, { SignedInAlready } from "@/pages/signup";
import SettingsPage from "@/pages/settings";
import InboxesPage from "@/pages/inboxes";
import ConnectPage from "@/pages/connect";

function Splash() {
  return <div className="grid min-h-svh place-items-center"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>;
}

export default function App() {
  const { data: session, isLoading, error } = useSession();
  if (isLoading) return <Splash />;
  if (error || !session) return <div className="grid min-h-svh place-items-center p-6 text-sm text-destructive">Could not reach the API: {(error as Error)?.message}</div>;
  const cloud = session.app_mode === "cloud";
  if (session.mode === "setup") return <Setup cloud={cloud} />;
  if (!session.authenticated) {
    if (session.mode === "access") return <div className="grid min-h-svh place-items-center p-6 text-center text-sm text-muted-foreground">Cloudflare Access did not authenticate this request.<br />Open this page through your Access login, then reload.</div>;
    return (
      <Routes>
        <Route path="/login" element={<Login cloud={cloud} />} />
        {cloud && <Route path="/signup" element={<Signup />} />}
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" replace />} />
      {cloud && <Route path="/signup" element={<SignedInAlready email={session.email} />} />}
      <Route element={<AppShell />}>
        <Route path="/inboxes" element={<InboxesPage />} />
        <Route path="/inboxes/:inboxId" element={<InboxesPage />} />
        <Route path="/inboxes/:inboxId/connect" element={<ConnectPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/inboxes" replace />} />
      </Route>
    </Routes>
  );
}
