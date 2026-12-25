"use client";

import { cva, type VariantProps } from "class-variance-authority";
import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { useNavigate } from "@/state/navigation";
import { Spinner } from "./motion";

/** shadcn/ui Button. The `btn` class keeps the sidebar, menu and viewer rules that place buttons. */
export const buttonVariants = cva(
  "btn rounded-md font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border border-border bg-card text-foreground hover:bg-subtle",
        primary: "primary border-transparent font-medium",
        ghost: "ghost",
        destructive:
          "border-transparent bg-negative text-white hover:bg-negative/85 disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#18181b]",
      },
      size: {
        default: "min-h-9 gap-1.5 px-3 py-1.5 text-[13px] [&_svg]:size-4",
        small: "min-h-8 gap-1 px-2.5 py-1 text-xs [&_svg]:size-3.5",
        icon: "size-9 min-h-0 p-0 [&_svg]:size-[17px]",
        iconSmall: "size-8 min-h-0 p-0 [&_svg]:size-[15px]",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

type Variants = VariantProps<typeof buttonVariants>;

/** `busy` marks an operation under way: a ring, no second press, and the button's own words for screen readers. */
export function Button({ variant, size, className, type = "button", busy, disabled, children, ...props }: ComponentProps<"button"> & Variants & { busy?: boolean }) {
  return (
    <button data-slot="button" type={type} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Link> & { href: string } & Variants) {
  const navigate = useNavigate();
  const onNavigate = navigate
    ? (e: { preventDefault: () => void }) => {
        e.preventDefault();
        navigate(props.href);
      }
    : undefined;
  return <Link onNavigate={onNavigate} data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
