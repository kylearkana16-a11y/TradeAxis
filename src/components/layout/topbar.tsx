"use client";

import { Moon, PanelLeft, Sun } from "lucide-react";
import { usePathname } from "next/navigation";
import { strategyName } from "@/lib/finance/attribution";
import { setUi, toggleTheme, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { Button } from "@/components/ui/button";
import { activeItem } from "./nav-items";

function useBreadcrumb() {
  const pathname = usePathname();
  const { accounts, strategies } = useWorkspace();
  const name = activeItem(pathname)?.name ?? "TradeAxis";
  const [, section, id] = pathname.split("/");
  if (!id) return name;
  if (id === "connections") return `${name} / Connections`;
  if (section === "accounts") return `${name} / ${accounts.find((a) => a.id === id)?.label ?? "Account"}`;
  if (section === "strategies") return `${name} / ${strategies.some((s) => s.id === id) ? strategyName(strategies, id) : "Strategy"}`;
  return `${name} / ${id}`;
}

export function Topbar() {
  const { theme, mobileNavOpen } = useUi();
  const breadcrumb = useBreadcrumb();
  const dark = theme === "dark";
  const ThemeIcon = dark ? Sun : Moon;
  const navLabel = mobileNavOpen ? "Close navigation" : "Open navigation";
  return (
    <header className="topbar">
      <div className="flex items-center gap-[10px]">
        <Button
          variant="ghost"
          className="mobile-top-toggle"
          aria-label={navLabel}
          title={navLabel}
          aria-expanded={mobileNavOpen}
          onClick={() => setUi({ mobileNavOpen: !mobileNavOpen })}
        >
          <PanelLeft size={18} aria-hidden="true" />
        </Button>
        <div className="breadcrumb">
          <strong>{breadcrumb}</strong>
        </div>
      </div>
      <div className="top-actions">
        <span className="demo">DEMO DATA</span>
        <Button variant="ghost" size="icon" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"} onClick={toggleTheme}>
          <ThemeIcon aria-hidden="true" />
        </Button>
      </div>
    </header>
  );
}
