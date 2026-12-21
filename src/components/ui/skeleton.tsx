import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * shadcn/ui Skeleton. It pulses only when the wait gets long, because the frames of the animation would delay the page that is being drawn,
 * and never for readers who prefer reduced motion.
 */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="skeleton" className={cn("animate-pulse [animation-delay:.5s] rounded-md bg-foreground/10 motion-reduce:animate-none", className)} {...props} />;
}
