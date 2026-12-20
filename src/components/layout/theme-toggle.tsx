"use client";

import { Moon, Sun } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { setTheme, useUi, type Theme } from "@/state/ui-store";

/** The selected look follows <html data-theme>, set before first paint, so a saved light theme never flashes as dark. */
export function ThemeToggle() {
  const { theme } = useUi("theme");
  return (
    <ToggleGroup
      type="single"
      aria-label="Theme"
      className="h-[34px] w-[70px]"
      value={theme}
      // Radix sends "" when the selected item is pressed again; the theme then stays as it is.
      onValueChange={(next) => next && setTheme(next as Theme)}
    >
      <ToggleGroupItem
        value="light"
        aria-label="Light mode"
        title="Light mode"
        className="bg-card text-foreground shadow-[0_0_0_1px_var(--line)] dark:bg-transparent dark:text-muted-foreground dark:shadow-none dark:hover:text-foreground"
      >
        <Sun aria-hidden="true" />
      </ToggleGroupItem>
      <ToggleGroupItem value="dark" aria-label="Dark mode" title="Dark mode" className="dark:bg-foreground/15 dark:text-foreground">
        <Moon aria-hidden="true" />
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
