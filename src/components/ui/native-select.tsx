import type { ComponentProps } from "react";

export interface SelectOption {
  value: string;
  label: string;
}

interface NativeSelectProps extends Omit<ComponentProps<"select">, "children"> {
  options: readonly SelectOption[];
  onValueChange?: (value: string) => void;
}

export function NativeSelect({ options, onValueChange, ...props }: NativeSelectProps) {
  return (
    <select onChange={onValueChange && ((e) => onValueChange(e.target.value))} {...props}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export const toOptions = (values: readonly string[]): SelectOption[] => values.map((value) => ({ value, label: value }));
