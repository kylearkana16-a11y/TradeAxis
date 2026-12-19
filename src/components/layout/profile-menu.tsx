"use client";

import { useRouter } from "next/navigation";
import { DropdownMenu } from "radix-ui";
import type { TraderProfile } from "@/lib/domain/types";
import { setDemoSignedOut, setUi } from "@/state/ui-store";
import { ProfilePhoto } from "./sidebar";

/** Account control anchored to the sidebar footer. The menu opens upward, or sideways when collapsed. */
export function ProfileMenu({ profile, collapsed }: { profile: TraderProfile; collapsed: boolean }) {
  const router = useRouter();
  const open = (href: string) => {
    setUi({ mobileNavOpen: false });
    router.push(href);
  };
  const signOut = () => {
    setDemoSignedOut(true);
    open("/signed-out");
  };
  const placement = collapsed
    ? ({ side: "right", align: "end", sideOffset: 12 } as const)
    : ({ side: "top", align: "start", sideOffset: 15 } as const);
  return (
    <div className="sidebar-profile-wrap">
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="sidebar-profile" aria-label="Trader account menu" title="Trader account menu">
            <span className="sidebar-profile-avatar">
              <ProfilePhoto photo={profile.photo} name={profile.name} />
            </span>
            <span className="sidebar-profile-text">
              <strong>{profile.name}</strong>
              <small>{profile.displayName}</small>
            </span>
            <span className="sidebar-profile-chevron" aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content className="sidebar-profile-menu" avoidCollisions={false} {...placement}>
          <DropdownMenu.Item asChild onSelect={() => open("/settings?tab=profile")}>
            <button type="button">
              <span className="simple-menu-icon" aria-hidden="true">⚙</span>Settings
            </button>
          </DropdownMenu.Item>
          <DropdownMenu.Item asChild onSelect={signOut}>
            <button type="button">
              <span className="simple-menu-icon logout-icon" aria-hidden="true">↪</span>Log out
            </button>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  );
}
