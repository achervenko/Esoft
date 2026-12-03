import { createHash } from 'node:crypto';
import type {
  Prisma,
  WarehouseIssueSheet,
  WarehouseIssueSheetLine,
} from '@prisma/client';
import { parseOneCIssueSheetDocument } from './one-c-issue-sheets';

type Document = ReturnType<typeof parseOneCIssueSheetDocument>;
type SourceLine = Document['lines'][number];
type Component = NonNullable<SourceLine['assembly']>['components'][number];

export function issueSheetDocumentHash(document: Document) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        ...document,
        lines: [...document.lines].sort((a, b) => a.rowNumber - b.rowNumber),
      }),
    )
    .digest('hex');
}

export async function recoverLegacySourceMatches(
  tx: Prisma.TransactionClient,
  sheet: WarehouseIssueSheet,
  sourceSystem: string,
  rows: WarehouseIssueSheetLine[],
) {
  if (!sheet.sourceHash || !rows.some((row) => row.externalItemId === null))
    return;
  const snapshots = await tx.warehouseIssueSheetSourceSnapshot.findMany({
    where: { sourceSystem, externalId: sheet.externalId },
    select: { payload: true },
  });
  // JSONB does not preserve key order. Reparse raw 1C data before comparing the applied hash.
  let previous: Document | undefined;
  for (const snapshot of snapshots) {
    try {
      const document = parseOneCIssueSheetDocument(snapshot.payload);
      if (issueSheetDocumentHash(document) === sheet.sourceHash) {
        previous = document;
        break;
      }
    } catch {
      // Invalid source snapshots are retained for audit only.
    }
  }
  if (!previous) return;
  const edits = await tx.auditLog.findMany({
    where: {
      entityType: 'warehouse_issue_sheet',
      entityStringId: String(sheet.id),
      fieldName: 'Лист выдачи',
    },
    select: { oldValue: true, newValue: true },
  });
  const manualChoices = new Set(
    edits.flatMap(({ oldValue, newValue }) => {
      if (!oldValue?.startsWith('{') || !newValue?.startsWith('{')) return [];
      try {
        type LineEdit = { line?: { id: string; itemId: string | null } };
        const before = (JSON.parse(oldValue) as LineEdit).line;
        const after = (JSON.parse(newValue) as LineEdit).line;
        return before &&
          after?.itemId &&
          before.id === after.id &&
          before.itemId !== after.itemId
          ? [`${after.id}:${after.itemId}`]
          : [];
      } catch {
        return [];
      }
    }),
  );
  for (const top of rows.filter((row) => row.kitLineId === null)) {
    const source = previous.lines.find(
      (line) => line.rowNumber === top.rowNumber,
    );
    if (!source || !!source.assembly !== (top.sourceAssembly !== null))
      continue;
    const restore = (
      row: WarehouseIssueSheetLine,
      item: SourceLine | Component,
    ) => {
      if (
        row.externalItemId !== null ||
        row.sourceArticle !== item.itemArticle ||
        row.sourceName !== item.itemName
      )
        return;
      row.externalItemId = item.itemId;
      row.manualItemMatch ||= manualChoices.has(`${row.id}:${row.itemId}`);
    };
    restore(top, source);
    const components = rows
      .filter((row) => row.kitLineId === top.id)
      .sort((a, b) => a.rowNumber - b.rowNumber);
    if (source.assembly?.components.length === components.length)
      components.forEach((row, index) =>
        restore(row, source.assembly!.components[index]),
      );
  }
}

export function assemblyId(row: { sourceAssembly?: unknown }) {
  const value = row.sourceAssembly;
  return value &&
    typeof value === 'object' &&
    'id' in value &&
    typeof value.id === 'string'
    ? value.id
    : null;
}

export function matchIssueSheetSourceLines<T extends WarehouseIssueSheetLine>(
  lines: SourceLine[],
  current: T[],
) {
  const result = new Map<SourceLine | Component, T>();
  const parents = current.filter((row) => row.kitLineId === null);
  const used = new Set<bigint>();
  const same = (line: SourceLine, row: T) =>
    row.externalItemId === line.itemId &&
    assemblyId(row) === (line.assembly?.id ?? null);
  for (const line of lines) {
    const row = parents.find(
      (row) => row.rowNumber === line.rowNumber && same(line, row),
    );
    if (row) {
      result.set(line, row);
      used.add(row.id);
    }
  }
  const unmatched = lines.filter((line) => !result.has(line));
  for (const line of unmatched) {
    const candidates = parents.filter(
      (row) =>
        !used.has(row.id) &&
        same(line, row) &&
        row.externalOrderId === line.orderId,
    );
    if (
      candidates.length === 1 &&
      unmatched.filter(
        (other) =>
          other.itemId === line.itemId &&
          other.assembly?.id === line.assembly?.id &&
          other.orderId === line.orderId,
      ).length === 1
    )
      result.set(line, candidates[0]);
  }
  for (const line of lines) {
    const parent = result.get(line);
    if (!parent || !line.assembly) continue;
    const old = current
      .filter((row) => row.kitLineId === parent.id)
      .sort((a, b) => a.rowNumber - b.rowNumber);
    const next = line.assembly.components;
    const sameSequence =
      old.length === next.length &&
      old.every((row, index) => row.externalItemId === next[index].itemId);
    for (const [index, component] of next.entries()) {
      const candidates = old.filter(
        (row) => row.externalItemId === component.itemId,
      );
      if (sameSequence) result.set(component, old[index]);
      else if (
        candidates.length === 1 &&
        next.filter((entry) => entry.itemId === component.itemId).length === 1
      )
        result.set(component, candidates[0]);
    }
  }
  return result;
}
