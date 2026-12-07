import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut, Mail, Plus, Settings, ShieldCheck } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { ThemeToggle } from "@/components/theme-toggle";
import { request, useSession } from "@/lib/api";
import { useQueues } from "@/lib/queue";
import { cn } from "@/lib/utils";

export const BRAND = "MailLess";

const titles: [RegExp, string][] = [[/^\/inboxes/, "Inboxes"], [/^\/settings/, "Account settings"]];

/** The unread count at the right edge of a sidebar row. */
function Count({ n }: { n: number }) {
  if (!n) return null;
  return <span className="ml-auto pl-2 text-xs font-semibold tabular-nums group-data-[collapsible=icon]:hidden">{n > 99 ? "99+" : n}</span>;
}

/** Eight well-separated hues, so two inboxes rarely look alike (a free hash over 360 degrees often lands two blues side by side). */
const INBOX_HUES = [25, 150, 250, 330, 85, 200, 290, 5];

/** The little colour dot that tells inboxes apart, the way labels do in a mail client. */
function InboxDot({ id }: { id: string }) {
  const hash = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
  return <span className="size-2.5 shrink-0 rounded-full" style={{ background: `oklch(0.7 0.15 ${INBOX_HUES[hash % INBOX_HUES.length]})` }} />;
}

function InboxList() {
  const queues = useQueues().data?.inboxes ?? [];
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Inboxes</SidebarGroupLabel>
      <SidebarGroupAction asChild title="New inbox">
        <NavLink to="/inboxes?new=1"><Plus /><span className="sr-only">New inbox</span></NavLink>
      </SidebarGroupAction>
      <SidebarGroupContent>
        <SidebarMenu>
          {queues.map((q) => (
            <SidebarMenuItem key={q.id}>
              <NavLink to={`/inboxes/${q.id}`}>
                {({ isActive }) => (
                  <SidebarMenuButton isActive={isActive} tooltip={q.name} asChild>
                    <span><InboxDot id={q.id} /><span className="flex-1 truncate">{q.name}</span><Count n={q.unread_count} /></span>
                  </SidebarMenuButton>
                )}
              </NavLink>
            </SidebarMenuItem>
          ))}
          {queues.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">No inboxes yet.</p>}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function AppSidebar() {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const logout = async () => {
    await request("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    qc.clear();
    window.location.assign("/"); // full reload: guarantees no signed-in state survives
  };
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <NavLink to="/inboxes">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Mail className="size-4" /></div>
                <span className="truncate font-semibold">{BRAND}</span>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <InboxList />
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <NavLink to="/settings">
                  {({ isActive }) => (
                    <SidebarMenuButton isActive={isActive} tooltip="Account settings" asChild>
                      <span><Settings /><span>Account settings</span></span>
                    </SidebarMenuButton>
                  )}
                </NavLink>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
              <ShieldCheck className="size-3.5" />
              <span className="truncate" title={session?.email}>{session?.email ?? "Cloudflare Access"}</span>
              <span className="ml-auto">v{session?.version}</span>
            </div>
          </SidebarMenuItem>
          {session?.mode === "password" && (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={logout} tooltip="Sign out"><LogOut /><span>Sign out</span></SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const title = titles.find(([re]) => re.test(pathname))?.[1] ?? "";
  // An inbox fills the window like a mail client; every other page is a normal scrolling page.
  const inboxes = pathname.startsWith("/inboxes");
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className={cn(inboxes && "h-svh overflow-hidden")}>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <Breadcrumb><BreadcrumbList><BreadcrumbItem><BreadcrumbPage>{title}</BreadcrumbPage></BreadcrumbItem></BreadcrumbList></Breadcrumb>
          <div className="ml-auto flex items-center gap-1">
            <Button asChild size="sm"><NavLink to="/inboxes?new=1"><Plus /> New inbox</NavLink></Button>
            <ThemeToggle />
          </div>
        </header>
        {inboxes
          ? <main className="min-h-0 flex-1"><Outlet /></main>
          : <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-4 md:p-6"><Outlet /></main>}
      </SidebarInset>
    </SidebarProvider>
  );
}
