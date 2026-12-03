import type { WarehouseIssueSheetLine } from '@prisma/client';
import { matchIssueSheetSourceLines } from './issue-sheets-source-matches';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';

export function issueSheetConflictChanges(
  document: ReturnType<typeof parseOneCIssueSheetDocument>,
  current: (WarehouseIssueSheetLine & { order: { number: string } | null })[],
) {
  const matches = matchIssueSheetSourceLines(document.lines, current);
  const parents = new Map(current.map((row) => [row.id, row]));
  const matched = new Set<bigint>();
  const before = (row: (typeof current)[number]) => ({
    name: row.sourceName ?? row.sourceArticle ?? 'Номенклатура',
    article: row.sourceArticle ?? null,
    quantity: row.quantity.toString(),
    unit: row.unitSnapshot,
    orderId: row.externalOrderId,
    kit:
      row.kitLineId === null
        ? null
        : (parents.get(row.kitLineId)?.sourceName ?? null),
  });
  const withOrder = (
    row: ReturnType<typeof before>,
    number?: string | null,
  ) => ({
    ...row,
    orderNumber: number ?? row.orderId,
  });
  type Position = ReturnType<typeof withOrder>;
  const changes: { before: Position | null; after: Position | null }[] = [];
  for (const line of document.lines) {
    const entries = [line, ...(line.assembly?.components ?? [])];
    for (const entry of entries) {
      const previous = matches.get(entry);
      if (previous) matched.add(previous.id);
      const next = {
        name: entry.itemName,
        article: entry.itemArticle,
        quantity: entry.quantity,
        unit: entry.unit,
        orderId: line.orderId,
        kit: entry === line ? null : line.itemName,
      };
      const old = previous ? before(previous) : null;
      if (!old || JSON.stringify(old) !== JSON.stringify(next))
        changes.push({
          before: old && withOrder(old, previous?.order?.number),
          after: withOrder(next, line.orderNumber),
        });
    }
  }
  for (const row of current)
    if (!matched.has(row.id))
      changes.push({
        before: withOrder(before(row), row.order?.number),
        after: null,
      });
  return changes;
}
