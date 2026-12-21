import { cva } from "class-variance-authority";
import { Label as LabelPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Surface, border and states shared by every text control. */
export const controlStyles = cva(
  "w-full min-w-0 rounded-md border border-border bg-card text-[13px] text-foreground placeholder:text-muted-foreground hover:border-muted-foreground/50 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-negative",
);

export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      type={type}
      className={cn(
        controlStyles(),
        "h-9 min-h-0 px-3 py-1.5 file:mr-3 file:h-6 file:cursor-pointer file:rounded file:border-0 file:bg-subtle file:px-2 file:text-xs file:font-medium file:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" className={cn(controlStyles(), "min-h-24 resize-y px-3 py-2 leading-normal", className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive.Root>) {
  return <LabelPrimitive.Root data-slot="label" className={cn("text-[13px] leading-snug font-medium", className)} {...props} />;
}

/** Native checkbox, so it submits with its form and keeps the platform's keyboard behaviour. */
export function Checkbox({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  return (
    <input
      data-slot="checkbox"
      type="checkbox"
      className={cn(
        "m-0 size-4 min-h-0 shrink-0 cursor-pointer p-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
      {...props}
    />
  );
}
