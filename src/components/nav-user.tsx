import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown, LogOut, Settings } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { request, useSession } from "@/lib/api";

/** The account at the foot of the sidebar: shadcn's `NavUser`, with account settings and sign out in its menu. */
export function NavUser() {
  const { data: session } = useSession();
  const { isMobile } = useSidebar();
  const qc = useQueryClient();
  const logout = async () => {
    await request("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    qc.clear();
    window.location.assign("/"); // full reload: guarantees no signed-in state survives
  };
  const who = session?.email ?? "Cloudflare Access";
  const face = <Avatar className="rounded-lg after:rounded-lg"><AvatarFallback className="rounded-lg">{who.slice(0, 2).toUpperCase()}</AvatarFallback></Avatar>;
  const name = (
    <span className="grid min-w-0 flex-1 text-left leading-tight">
      <span className="truncate text-sm font-medium">{who}</span>
      <span className="truncate text-xs text-muted-foreground">v{session?.version}</span>
    </span>
  );

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" aria-label="Account menu" className="data-open:bg-sidebar-accent data-open:text-sidebar-accent-foreground">
              {face}{name}<ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-56" side={isMobile ? "top" : "right"} align="end" sideOffset={4}>
            <DropdownMenuLabel className="flex items-center gap-2 font-normal text-foreground">{face}{name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild><Link to="/settings"><Settings />Account settings</Link></DropdownMenuItem>
            {session?.mode === "password" && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void logout()}><LogOut />Log out</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
