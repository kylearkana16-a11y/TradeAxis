import type { KeyboardEvent, ReactNode } from "react";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  numeric?: boolean;
  /** Extra class for the cell, e.g. a positive/negative tone. */
  tone?: (row: T) => string;
}

interface DataTableProps<T> {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  empty: string;
  onOpen?: (row: T) => void;
  rowLabel?: (row: T) => string;
  className?: string;
}

export function DataTable<T>({ columns, rows, rowKey, empty, onOpen, rowLabel, className }: DataTableProps<T>) {
  const interactive = (row: T) =>
    onOpen && {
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
          {columns.map((c, i) => (
            <TableHead key={i} className={c.numeric ? "num" : undefined}>
              {c.header}
            </TableHead>
          ))}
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
