"use client";

import { PrivateImage } from "@/components/common/private-file";
import { PanelLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isImageData } from "@/lib/files";
import { cn } from "@/lib/utils";
import { useNavigate, usePendingSection } from "@/state/navigation";
import { setUi, toggleSidebarCollapsed, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { DataImage } from "@/components/common/primitives";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { activeItem, NAV_GROUPS } from "./nav-items";
import { ProfileMenu } from "./profile-menu";
import { useIsMobile } from "./use-is-mobile";

/** Initials until a photo exists. Personal (P2H): the private photo through a short-lived address. */
export function ProfilePhoto({ photo, name, fileId }: { photo: string; name: string; fileId?: string }) {
  if (fileId) return <PrivateImage fileId={fileId} alt="Trader profile photo" />;
  if (isImageData(photo)) return <DataImage src={photo} alt="Trader profile photo" />;
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join("") || "AX";
}

export function Sidebar() {
  const pathname = usePathname();
  const { sidebarCollapsed, mobileNavOpen } = useUi("sidebarCollapsed", "mobileNavOpen");
  const { profile } = useWorkspace();
  const mobile = useIsMobile();
  const collapsed = sidebarCollapsed && !mobile;
  const navigate = useNavigate();
  const active = activeItem(pathname);
  // The item of the page being opened is marked at once.
  const opening = usePendingSection();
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
                      onNavigate={(e) => {
                        if (!navigate) return;
                        e.preventDefault();
                        navigate(href);
                      }}
                      onClick={(e) => {
                        // Opening in a new tab leaves this page as it is.
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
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
