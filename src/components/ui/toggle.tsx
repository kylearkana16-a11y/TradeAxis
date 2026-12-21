"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Toggle as TogglePrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const toggleVariants = cva(
  "shrink-0 border-0 bg-transparent font-medium whitespace-nowrap text-muted-foreground hover:bg-transparent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=on]:text-foreground",
  {
    variants: {
      variant: {
        segmented: "min-h-7 rounded-md px-2.5 py-1 text-xs focus-visible:outline-offset-0 data-[state=on]:bg-card data-[state=on]:shadow-[0_0_0_1px_var(--line)]",
        underline:
          "min-h-10 rounded-none border-b-2 border-b-transparent px-3 py-2 text-[13px] focus-visible:outline-offset-[-2px] data-[state=on]:border-b-foreground",
      },
    },
    defaultVariants: { variant: "segmented" },
  },
);

export type ToggleVariant = NonNullable<VariantProps<typeof toggleVariants>["variant"]>;

/** shadcn/ui Toggle: a pressed or unpressed button. */
export function Toggle({ className, variant, ...props }: ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return <TogglePrimitive.Root data-slot="toggle" className={cn(toggleVariants({ variant }), className)} {...props} />;
}
