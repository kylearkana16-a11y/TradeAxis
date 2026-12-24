"use client";

import { PanelLeft } from "lucide-react";
import { strategyName } from "@/lib/finance/attribution";
import { PERSONAL } from "@/lib/mode";
import { useTargetPath } from "@/state/navigation";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { Button } from "@/components/ui/button";
import { activeItem } from "./nav-items";
import { CurrencySelect } from "./currency-select";
import { ThemeToggle } from "./theme-toggle";

function useBreadcrumb() {
  const pathname = useTargetPath();
  const { accounts, strategies } = useWorkspace();
  const name = activeItem(pathname)?.name ?? "TradeAxis";
  const [, section, id, detail] = pathname.split("/");
  if (!id) return name;
  if (id === "connections") return `${name} / Connections`;
  if (section === "accounts") return `${name} / ${accounts.find((a) => a.id === id)?.label ?? "Account"}`;
  if (section === "strategies") return `${name} / ${strategies.some((s) => s.id === id) ? strategyName(strategies, id) : "Strategy"}`;
  return `${name} / ${detail ?? id}`;
}

export function Topbar() {
  const { mobileNavOpen } = useUi("mobileNavOpen");
  const breadcrumb = useBreadcrumb();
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
        {!PERSONAL && <span className="demo">DEMO DATA</span>}
        <CurrencySelect />
        <ThemeToggle />
      </div>
    </header>
  );
}
