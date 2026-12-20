"use client";

import { PanelLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { isImageData } from "@/lib/files";
import { cn } from "@/lib/utils";
import { setUi, toggleSidebarCollapsed, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { DataImage } from "@/components/common/primitives";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { activeItem, NAV_GROUPS } from "./nav-items";
import { ProfileMenu } from "./profile-menu";
import { useIsMobile } from "./use-is-mobile";

export function ProfilePhoto({ photo, name }: { photo: string; name: string }) {
  if (isImageData(photo)) return <DataImage src={photo} alt="Trader profile photo" />;
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join("") || "AX";
}

export function Sidebar() {
  const pathname = usePathname();
  const { sidebarCollapsed, mobileNavOpen } = useUi("sidebarCollapsed", "mobileNavOpen");
  const { profile } = useWorkspace();
  const mobile = useIsMobile();
  const collapsed = sidebarCollapsed && !mobile;
  // The new page is drawn after the click. The pressed item is marked at once, until the path changes.
  const [pressed, setPressed] = useState<{ href: string; from: string } | null>(null);
  // Forgotten once the path changes, so that Back does not mark it again.
  if (pressed && pressed.from !== pathname) setPressed(null);
  const opening = pressed?.from === pathname && pressed.href !== pathname ? pressed.href : null;
  const active = activeItem(pathname);
  const toggleLabel = mobile ? "Close navigation" : sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar";

  return (
    <aside id="sidebar" className={cn(mobileNavOpen && "open")}>
      <div className="sidebar-toolbar">
        <div className="axis-sidebar-brand">
          <span className="axis-brand-symbol" aria-hidden="true" />
          <strong>TradeAxis</strong>
        </div>
        <button
          type="button"
          className="sidebar-toggle"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={mobile ? mobileNavOpen : !sidebarCollapsed}
          onClick={() => (mobile ? setUi({ mobileNavOpen: false }) : toggleSidebarCollapsed())}
        >
          <PanelLeft size={17} aria-hidden="true" />
        </button>
      </div>
      <TooltipProvider>
        <nav className="nav" aria-label="Main navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="nav-group">
              <div className="nav-label">{group.label}</div>
              {group.items.map(({ name, href, icon: Icon }) => (
                <Tooltip key={href} open={collapsed ? undefined : false}>
                  <TooltipTrigger asChild>
                    <Link
                      href={href}
                      prefetch
                      data-pending={opening === href || undefined}
                      className={cn("btn", (opening ?? active?.href) === href && "active")}
                      aria-label={name}
                      aria-current={active?.href === href ? "page" : undefined}
                      onClick={(e) => {
                        // Opening in a new tab leaves this page as it is.
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                        setPressed({ href, from: pathname });
                        setUi({ mobileNavOpen: false, ...(href === "/accounts" || href === "/prop-firms" ? { accountFilter: "all" } : {}) });
                      }}
                    >
                      <span className="ni" aria-hidden="true">
                        <Icon strokeWidth={1.75} />
                      </span>
                      <span className="nav-text">{name}</span>
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right">{name}</TooltipContent>
                </Tooltip>
              ))}
            </div>
          ))}
        </nav>
      </TooltipProvider>
      <ProfileMenu profile={profile} collapsed={collapsed} />
    </aside>
  );
}
