import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { controlStyles } from "./input";

export interface SelectOption {
  value: string;
  label: string;
}

interface NativeSelectProps extends Omit<ComponentProps<"select">, "children"> {
  options: readonly SelectOption[];
  onValueChange?: (value: string) => void;
}

/** shadcn/ui Native Select. It fills a form field and otherwise fits its longest option. */
export function NativeSelect({ options, onValueChange, className, ...props }: NativeSelectProps) {
  return (
    <div
      data-slot="native-select-wrapper"
      className="relative w-fit max-w-[280px] min-w-0 in-[.profile-field]:w-full in-[.profile-field]:max-w-none in-[.strategy-tag-editor]:w-full in-[.strategy-tag-editor]:max-w-80"
    >
      <select
        data-slot="native-select"
        onChange={onValueChange && ((e) => onValueChange(e.target.value))}
        className={cn(controlStyles(), "h-9 min-h-0 max-w-none cursor-pointer appearance-none truncate py-1 pr-8 pl-3 font-medium", className)}
        {...props}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}

export const toOptions = (values: readonly string[]): SelectOption[] => values.map((value) => ({ value, label: value }));
