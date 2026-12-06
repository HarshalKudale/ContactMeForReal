import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { LayoutDashboard, Inbox, Mail, MailCheck, Settings, ShieldCheck, LogOut, Workflow, Plus } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { ThemeToggle } from "@/components/theme-toggle";
import { api, useMappings, useSession } from "@/lib/api";
import { formSource } from "@/lib/site";

const nav = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/mappings", label: "Forms", icon: Workflow },
  { to: "/messages", label: "Messages", icon: Inbox },
  { to: "/addresses", label: "Inboxes", icon: MailCheck },
  { to: "/settings", label: "Settings", icon: Settings },
];

const titles: [RegExp, string][] = [
  [/^\/mappings\/new/, "New form"], [/^\/mappings\/.+/, "Form"], [/^\/mappings/, "Forms"], [/^\/messages/, "Messages"], [/^\/addresses/, "Inboxes"], [/^\/connect/, "Connect Cloudflare"],
   [/^\/settings/, "Settings"], [/^\//, "Overview"],
];

function AppSidebar() {
  const { data: session } = useSession();
  const { data } = useMappings();
  const qc = useQueryClient();
  const logout = async () => {
    await api("/logout", { method: "POST", body: {} }).catch(() => {});
    qc.clear();
    window.location.assign("/"); // full reload: guarantees no signed-in state survives
  };
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <NavLink to="/">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Mail className="size-4" /></div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">ContactMeForReal</span>
                  <span className="truncate text-xs text-muted-foreground">Form → inbox relay</span>
                </div>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Dashboard</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {nav.map((n) => (
                <SidebarMenuItem key={n.to}>
                  <NavLink to={n.to} end={n.end}>
                    {({ isActive }) => (
                      <SidebarMenuButton isActive={isActive} tooltip={n.label} asChild>
                        <span><n.icon /><span>{n.label}</span></span>
                      </SidebarMenuButton>
                    )}
                  </NavLink>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Your forms</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {(data?.mappings ?? []).slice(0, 8).map((m) => (
                <SidebarMenuItem key={m.id}>
                  <NavLink to={`/mappings/${m.id}`}>
                    {({ isActive }) => (
                      <SidebarMenuButton isActive={isActive} size="lg" tooltip={`${m.name} · ${formSource(m)}`} asChild>
                        <span>
                          <span className={`size-2 shrink-0 rounded-full ${m.status === "active" ? "bg-emerald-500" : "bg-muted-foreground/40"}`} />
                          <span className="grid min-w-0 flex-1 leading-tight">
                            <span className="truncate">{m.name}</span>
                            <span className="truncate text-xs text-muted-foreground">{formSource(m)}</span>
                          </span>
                        </span>
                      </SidebarMenuButton>
                    )}
                  </NavLink>
                </SidebarMenuItem>
              ))}
              <SidebarMenuItem>
                <NavLink to="/mappings/new">
                  <SidebarMenuButton tooltip="New form" asChild className="text-muted-foreground"><span><Plus /><span>New form</span></span></SidebarMenuButton>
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
              <span className="truncate">{session?.mode === "access" ? (session.email ?? "Cloudflare Access") : "Password session"}</span>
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
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <Breadcrumb><BreadcrumbList><BreadcrumbItem><BreadcrumbPage>{title}</BreadcrumbPage></BreadcrumbItem></BreadcrumbList></Breadcrumb>
          <div className="ml-auto flex items-center gap-1">
            <Button asChild size="sm"><NavLink to="/mappings/new"><Plus /> New form</NavLink></Button>
            <ThemeToggle />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-4 md:p-6"><Outlet /></main>
      </SidebarInset>
    </SidebarProvider>
  );
}
