# Strategy lifecycle: recommendation

Status: recommendation only. Nothing here is implemented; each item needs owner approval. V13 has no archive or delete control.

## What depends on a strategy

- Trades: the source tag or the owner's re-attribution (`attribution.ts`). Trades tagged to an unknown strategy become Unassigned.
- Account plans (`assignments`), the Analytics and Reports strategy filters, and the strategy's own pages.

Deleting a strategy would therefore silently move its history to Unassigned and change past reports.

## Recommendation: archive, do not delete

1. Add an optional `archivedAt` date to the strategy. Archiving changes nothing else and can be undone.
2. Keep every tagged trade, figure, rule and reference image. Totals must be identical before and after archiving.
3. Keep account plans stored, but leave archived strategies out of assignment choices and planned-account counts.
4. Hide archived strategies from the default list, behind an "Archived" view, and from the choices for tagging a trade. A trade already tagged keeps its strategy, labelled "archived".
5. Keep archived strategies selectable in Analytics and Reports, labelled "archived", so past reports can be reproduced.
6. Keep the name reserved, so one name never covers two strategies.
7. Allow permanent deletion only for a strategy that never had a tagged trade, after confirmation.

## Owner decisions needed

- Approve archiving, and where its control goes, since V13 shows none.
- Approve or reject permanent deletion of unused strategies (item 7).
- With the backend: whether archive and restore are written to the audit history.
