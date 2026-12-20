import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui Table. Wide tables scroll inside their own container, never the page. */
export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div data-slot="table-container" className={cn("scroll-table relative", className)}>
      <table data-slot="table" className="text-[13px]" {...props} />
    </div>
  );
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return <tr data-slot="table-row" className={cn("transition-colors", className)} {...props} />;
}

const EDGES = "first:pl-4 last:pr-4 min-[851px]:first:pl-5 min-[851px]:last:pr-5";

export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return <th data-slot="table-head" scope="col" className={cn("h-9 px-3 py-0 text-xs font-medium", EDGES, className)} {...props} />;
}

export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn("px-3 py-2.5 tabular-nums", EDGES, className)} {...props} />;
}
