import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui Badge. The surface and ink of each tone come from the `badge` status classes. */
const badgeVariants = cva("badge h-5 gap-1 rounded-md border border-transparent px-1.5 py-0 text-[11px] font-medium [&_svg]:size-3 [&_svg]:shrink-0", {
  variants: {
    tone: {
      neutral: "neutral",
      info: "info",
      pending: "pending",
      received: "received",
      breached: "breached",
    },
  },
});

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export function StatusBadge({ tone, className, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ tone }), className)} {...props} />;
}
