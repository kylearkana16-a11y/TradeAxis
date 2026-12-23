"use client";

import { ChevronsUpDown, LogOut, Settings } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { TraderProfile } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { signOut as endSession } from "@/server/actions/auth";
import { useNavigate } from "@/state/navigation";
import { setDemoSignedOut, setUi } from "@/state/ui-store";
import { ProfilePhoto } from "./sidebar";

/** Account control anchored to the sidebar footer. The menu opens upward, or sideways when collapsed. */
export function ProfileMenu({ profile, collapsed }: { profile: TraderProfile; collapsed: boolean }) {
  const navigate = useNavigate();
  const open = (href: string) => {
    setUi({ mobileNavOpen: false });
    navigate?.(href);
  };
  const signOut = () => {
    // A full page load, whatever the answer was: it drops every record, page and form held in memory.
    if (PERSONAL) return void endSession().finally(() => window.location.replace("/login"));
    setDemoSignedOut(true);
    open("/signed-out");
  };
  const placement = collapsed
    ? ({ side: "right", align: "end", sideOffset: 12 } as const)
    : ({ side: "top", align: "start", sideOffset: 8 } as const);
  return (
    <div className="sidebar-profile-wrap">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="sidebar-profile" aria-label="Trader account menu" title="Trader account menu">
            <span className="sidebar-profile-avatar">
              <ProfilePhoto photo={profile.photo} name={profile.name} fileId={profile.photoFileId} />
            </span>
            <span className="sidebar-profile-text">
              <strong>{profile.name}</strong>
              <small>{profile.displayName}</small>
            </span>
            <ChevronsUpDown className="sidebar-profile-text size-3.5 max-w-3.5 text-muted-foreground" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className={collapsed ? "w-[170px]" : "w-(--radix-dropdown-menu-trigger-width)"}
          avoidCollisions={false}
          {...placement}
        >
          <DropdownMenuItem onSelect={() => open("/settings?tab=profile")}>
            <Settings aria-hidden="true" />
            Settings
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={signOut}>
            <LogOut aria-hidden="true" />
            Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
