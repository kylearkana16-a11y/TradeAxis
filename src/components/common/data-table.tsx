import type { KeyboardEvent, ReactNode } from "react";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { IntentProps } from "@/state/navigation";

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  numeric?: boolean;
  /** Makes the header a sort button when the table supports sorting. */
  sortBy?: (row: T) => string | number | null | undefined;
  /** Extra class for the cell, e.g. a positive/negative tone. */
  tone?: (row: T) => string;
}

interface DataTableProps<T> {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  empty: string;
  onOpen?: (row: T) => void;
  /** Prefetches the page that a row opens. Covers the buttons inside the row. */
  intent?: (row: T) => IntentProps;
  rowLabel?: (row: T) => string;
  className?: string;
  sort?: { header: string; desc: boolean };
  onSort?: (header: string) => void;
}

export function DataTable<T>({ columns, rows, rowKey, empty, onOpen, intent, rowLabel, className, sort, onSort }: DataTableProps<T>) {
  const interactive = (row: T) =>
    onOpen && {
      ...intent?.(row),
      className: "account-row",
      tabIndex: 0,
      "aria-label": rowLabel?.(row),
      onClick: () => onOpen(row),
      onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
        if (e.key === "Enter" && e.target === e.currentTarget) onOpen(row);
      },
    };
  return (
    <Table className={className}>
      <thead>
        <TableRow>
          {columns.map((c, i) => {
            const direction = onSort && c.sortBy && sort?.header === c.header ? (sort.desc ? "descending" : "ascending") : undefined;
            return (
              <TableHead key={i} className={c.numeric ? "num" : undefined} aria-sort={direction}>
                {onSort && c.sortBy ? (
                  <button type="button" className="sort-button" onClick={() => onSort(c.header)}>
                    {c.header}
                    {direction && <span aria-hidden="true">{direction === "descending" ? " ↓" : " ↑"}</span>}
                  </button>
                ) : (
                  c.header
                )}
              </TableHead>
            );
          })}
        </TableRow>
      </thead>
      <tbody>
        {rows.map((row) => (
          <TableRow key={rowKey(row)} {...interactive(row)}>
            {columns.map((c, i) => (
              <TableCell key={i} className={cn(c.numeric && "num", c.tone?.(row)) || undefined}>
                {c.cell(row)}
              </TableCell>
            ))}
          </TableRow>
        ))}
        {!rows.length && (
          <TableRow>
            <TableCell colSpan={columns.length} className="py-6 text-center text-muted-foreground">{empty}</TableCell>
          </TableRow>
        )}
      </tbody>
    </Table>
  );
}
