import { useEffect } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Inbox, Mail, Plus } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { InboxDot } from "@/components/inbox/inbox-dot";
import { NavUser } from "@/components/nav-user";
import { ThemeToggle } from "@/components/theme-toggle";
import { useQueues } from "@/lib/queue";

export const BRAND = "TicketBoard";

const titles: [RegExp, string][] = [[/^\/inboxes/, "Inboxes"], [/^\/settings/, "Account settings"]];

/** The unread count at the right edge of a sidebar row. */
function Count({ n }: { n: number }) {
  if (!n) return null;
  return <span className="ml-auto pl-2 text-xs font-semibold tabular-nums group-data-[collapsible=icon]:hidden">{n > 99 ? "99+" : n}</span>;
}

function InboxNav() {
  const { pathname } = useLocation();
  const queues = useQueues().data?.inboxes ?? [];
  return (
    <>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={pathname === "/inboxes"} tooltip="All inboxes">
                <Link to="/inboxes"><Inbox /><span className="flex-1 truncate">All inboxes</span><Count n={queues.reduce((n, q) => n + q.unread_count, 0)} /></Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Inboxes</SidebarGroupLabel>
        <SidebarGroupAction asChild title="New inbox">
          <Link to="/inboxes?new=1"><Plus /><span className="sr-only">New inbox</span></Link>
        </SidebarGroupAction>
        <SidebarGroupContent>
          <SidebarMenu>
            {queues.map((q) => (
              <SidebarMenuItem key={q.id}>
                <SidebarMenuButton asChild isActive={pathname === `/inboxes/${q.id}` || pathname.startsWith(`/inboxes/${q.id}/`)} tooltip={q.name}>
                  <Link to={`/inboxes/${q.id}`}>
                    <span className="flex size-4 shrink-0 items-center justify-center"><InboxDot id={q.id} /></span>
                    <span className="flex-1 truncate">{q.name}</span><Count n={q.unread_count} />
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
            {queues.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">No inboxes yet.</p>}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </>
  );
}

function AppSidebar() {
  // On a phone the sidebar covers the page, so get out of the way once something is picked.
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link to="/inboxes">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Mail className="size-4" /></div>
                <span className="truncate font-semibold">{BRAND}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent><InboxNav /></SidebarContent>
      <SidebarFooter><NavUser /></SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const title = titles.find(([re]) => re.test(pathname))?.[1] ?? "";
  // An inbox fills the window like a mail client; every other page is one scrolling column under the header.
  const inboxes = pathname.startsWith("/inboxes");
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="h-svh overflow-hidden">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4 data-vertical:self-center" />
          <Breadcrumb><BreadcrumbList><BreadcrumbItem><BreadcrumbPage>{title}</BreadcrumbPage></BreadcrumbItem></BreadcrumbList></Breadcrumb>
          <div className="ml-auto flex items-center gap-1">
            <Button asChild size="sm"><NavLink to="/inboxes?new=1"><Plus /> New inbox</NavLink></Button>
            <ThemeToggle />
          </div>
        </header>
        {inboxes
          ? <main className="min-h-0 flex-1"><Outlet /></main>
          : (
            <main className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
              <div className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-6"><Outlet /></div>
            </main>
          )}
      </SidebarInset>
    </SidebarProvider>
  );
}
