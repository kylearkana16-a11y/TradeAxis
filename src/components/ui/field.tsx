import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Input, Label } from "./input";

interface FieldProps {
  label: string;
  htmlFor: string;
  help?: string;
  full?: boolean;
  children: ReactNode;
}

export function Field({ label, htmlFor, help, full, children }: FieldProps) {
  return (
    <div className={cn("profile-field", full && "full")}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {help && <span className="help">{help}</span>}
    </div>
  );
}

type TextFieldProps = Omit<FieldProps, "children" | "htmlFor"> & ComponentProps<"input"> & { id: string };

/** Labelled input whose form name defaults to its id. */
export function TextField({ label, help, full, ...input }: TextFieldProps) {
  return (
    <Field label={label} htmlFor={input.id} help={help} full={full}>
      <Input name={input.id} {...input} />
    </Field>
  );
}

/** Trimmed text value of a form control. */
export const formText = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
