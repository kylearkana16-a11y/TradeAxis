/** The page buttons to show (0-based), with `null` where pages are left out: 1 2 3 … 6, 1 … 4 5 6 … 12. At most seven entries. */
export function pageButtons(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i);
  const near = page <= 2 ? [0, 1, 2, 3] : page >= pages - 3 ? [pages - 4, pages - 3, pages - 2, pages - 1] : [page - 1, page, page + 1];
  const shown = [...new Set([0, ...near, pages - 1])].sort((a, b) => a - b);
  return shown.flatMap((p, i) => (i && p - shown[i - 1] > 1 ? [null, p] : [p]));
}
