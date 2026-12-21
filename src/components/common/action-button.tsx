"use client";

import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface ActionButtonProps {
  icon: LucideIcon;
  tip: string;
  label: string;
  destructive?: boolean;
  onClick: () => void;
}

/** Icon button of a table row, with a tooltip. */
export function ActionButton({ icon: Icon, tip, label, destructive, onClick }: ActionButtonProps) {
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="iconSmall"
            aria-label={label}
            className={cn(destructive ? "text-negative hover:bg-[var(--redBg)]" : "text-muted-foreground hover:bg-subtle hover:text-foreground")}
            onClick={onClick}
          >
            <Icon aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {tip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
