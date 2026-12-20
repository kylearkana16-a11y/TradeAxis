import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
}

interface NativeSelectProps extends Omit<ComponentProps<"select">, "children"> {
  options: readonly SelectOption[];
  onValueChange?: (value: string) => void;
  /** The shadcn/ui control with its own chevron. Without it, the select follows the V13 form styles. */
  styled?: boolean;
}

export function NativeSelect({ options, onValueChange, styled, className, ...props }: NativeSelectProps) {
  const select = (
    <select
      onChange={onValueChange && ((e) => onValueChange(e.target.value))}
      className={cn(
        styled &&
          "h-[34px] min-h-0 w-full max-w-none min-w-0 appearance-none truncate rounded-md border border-border bg-card py-1 pr-8 pl-3 text-xs font-medium hover:bg-subtle",
        className,
      ) || undefined}
      {...props}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  if (!styled) return select;
  return (
    <div data-slot="native-select-wrapper" className="relative w-fit min-w-0">
      {select}
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}

export const toOptions = (values: readonly string[]): SelectOption[] => values.map((value) => ({ value, label: value }));
