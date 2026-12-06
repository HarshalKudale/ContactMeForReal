import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useInstance, useMappings, useSession } from "@/lib/api";
import { AppShell } from "@/components/app-shell";
import Login from "@/pages/login";
import { Locked } from "@/pages/locked";
import Overview from "@/pages/overview";
import Mappings from "@/pages/mappings";
import MappingWizard from "@/pages/mapping-wizard";
import MappingDetail from "@/pages/mapping-detail";
import Messages from "@/pages/messages";
import SettingsPage from "@/pages/settings";
import Addresses from "@/pages/addresses";
import ConnectPage, { SKIP_KEY } from "@/pages/connect";

function Splash() {
  return <div className="grid min-h-svh place-items-center"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>;
}

/** First run: connect Cloudflare, then create the first form, instead of an empty overview. */
function FirstRunGate({ children }: { children: React.ReactNode }) {
  const { data, isLoading } = useMappings();
  const { data: instance, isLoading: loadingInstance } = useInstance();
  const { pathname } = useLocation();
  if (isLoading || loadingInstance) return <Splash />;
  if (data && data.mappings.length === 0 && pathname === "/") {
    const connected = instance?.instance.cloudflare.token_configured;
    if (!connected && !localStorage.getItem(SKIP_KEY)) return <Navigate to="/connect" replace />;
    return <Navigate to="/mappings/new?first=1" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  const { data: session, isLoading, error } = useSession();
  if (isLoading) return <Splash />;
  if (error || !session) return <div className="grid min-h-svh place-items-center p-6 text-sm text-destructive">Could not reach the API: {(error as Error)?.message}</div>;
  if (session.mode === "locked") return <Locked session={session} />;
  if (!session.authenticated) {
    if (session.mode === "access") return <div className="grid min-h-svh place-items-center p-6 text-center text-sm text-muted-foreground">Cloudflare Access did not authenticate this request.<br />Open this page through your Access login, then reload.</div>;
    return <Routes><Route path="/login" element={<Login />} /><Route path="*" element={<Navigate to="/login" replace />} /></Routes>;
  }
  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" replace />} />
      {/* Full-screen onboarding pages: no dashboard chrome. */}
      <Route path="/connect" element={<ConnectPage />} />
      <Route path="/mappings/new" element={<MappingWizard />} />
      <Route element={<AppShell />}>
        <Route path="/" element={<FirstRunGate><Overview /></FirstRunGate>} />
        <Route path="/mappings" element={<Mappings />} />
        <Route path="/mappings/:id" element={<MappingDetail />} />
        <Route path="/messages" element={<Messages />} />
        <Route path="/addresses" element={<Addresses />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
