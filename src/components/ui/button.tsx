import { cva, type VariantProps } from "class-variance-authority";
import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** `outline`, `sm` and `icon` are the shadcn/ui styles used by the V16 shell and Overview; the rest map to V13 classes. */
const buttonVariants = cva("btn", {
  variants: {
    variant: {
      default: "",
      primary: "primary",
      ghost: "ghost",
      outline: "border border-border bg-card text-foreground hover:bg-subtle",
    },
    size: {
      default: "",
      small: "small",
      sm: "min-h-[30px] gap-1.5 rounded-md px-2.5 py-1 text-xs [&_svg]:size-3.5 [&_svg]:shrink-0",
      icon: "size-[34px] min-h-0 rounded-md p-0 [&_svg]:size-[17px]",
    },
  },
});

type Variants = VariantProps<typeof buttonVariants>;

export function Button({ variant, size, className, type = "button", ...props }: ComponentProps<"button"> & Variants) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Link> & Variants) {
  return <Link className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
