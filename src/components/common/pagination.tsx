"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { pageOf } from "@/lib/analytics/explorer";
import { pageButtons } from "@/lib/pages";

export interface Paging<T> extends ReturnType<typeof pageOf<T>> {
  total: number;
  size: number;
  /** Changes only when the reader turns the page or chooses another size, never when the rows update. */
  turn: string;
  setPage: (page: number) => void;
  setSize: (size: number) => void;
}

/**
 * Pages of a list that keeps changing under the reader. The chosen page stays while rows update; when it no longer exists the last page is
 * shown; another `scope` (account, tab) starts at the first page.
 */
export function usePaging<T>(rows: readonly T[], scope: string, initialSize: number): Paging<T> {
  const [size, setSize] = useState(initialSize);
  const [chosen, setChosen] = useState({ scope, page: 0 });
  const paged = pageOf(rows, chosen.scope === scope ? chosen.page : 0, size);
  return {
    ...paged,
    total: rows.length,
    size,
    turn: `${scope}:${paged.page}:${size}`,
    setPage: (page) => setChosen({ scope, page }),
    // The first row on screen stays on screen.
    setSize: (next) => (setSize(next), setChosen({ scope, page: Math.floor((Math.max(paged.from, 1) - 1) / next) })),
  };
}

interface PaginationProps {
  paging: Paging<unknown>;
  /** What is counted, in the plural: "positions". */
  noun: string;
  sizes: readonly number[];
}

/** "Showing 1–5 of 28 positions", Previous, numbered pages, Next and the page size. With one page, only the count. */
export function Pagination({ paging: { from, to, total, page, pages, size, setPage, setSize }, noun, sizes }: PaginationProps) {
  if (!total) return null;
  return (
    <nav className="pager" aria-label={`Pages of ${noun}`} data-testid="pager">
      <span className="pager-range" aria-live="polite">{`Showing ${from}–${to} of ${total} ${total === 1 ? noun.replace(/s$/, "") : noun}`}</span>
      {total > Math.min(...sizes) && (
        <div className="pager-pages">
          <NativeSelect
            aria-label="Rows per page"
            className="h-8 text-xs"
            value={String(size)}
            options={sizes.map((n) => ({ value: String(n), label: `${n} rows` }))}
            onValueChange={(v) => setSize(Number(v))}
          />
          <Button size="small" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          {pageButtons(page, pages).map((p, i) =>
            p === null ? (
              <span key={`gap-${i}`} className="pager-gap" aria-hidden="true">…</span>
            ) : (
              <Button key={p} size="small" variant={p === page ? "primary" : "default"} className="pager-page" aria-label={`Page ${p + 1}`} aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>
                {p + 1}
              </Button>
            ),
          )}
          <Button size="small" disabled={page === pages - 1} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </nav>
  );
}
