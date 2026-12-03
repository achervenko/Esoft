import { AuditAction, Prisma, type WarehouseIssueSheet } from '@prisma/client';
import { sheetDto } from './issue-sheets.model';
import type { WarehouseIssueSheetTransactions } from './issue-sheets-transaction.service';
import type { OneCIssueSheetMappingService } from './one-c-issue-sheet-mapping.service';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';
import { recoverLegacySourceMatches } from './issue-sheets-source-matches';
import { writeStartedRevision } from './issue-sheets-revision-plan';

export async function writeImportedDocument(
  tx: Prisma.TransactionClient,
  transactions: WarehouseIssueSheetTransactions,
  mapping: OneCIssueSheetMappingService,
  previous: WarehouseIssueSheet | null,
  needsComponents: boolean,
  sourceHash: string,
  document: ReturnType<typeof parseOneCIssueSheetDocument>,
  sourceSystem: string,
  actor: string,
  signal?: AbortSignal,
) {
  const warehouseId = await mapping.resolveWarehouse(
    tx,
    sourceSystem,
    document.lines[0].warehouseId,
  );
  const existingRowNumbers =
    needsComponents && previous
      ? (
          await tx.warehouseIssueSheetLine.findMany({
            where: { issueSheetId: previous.id },
            select: { rowNumber: true },
          })
        ).map(({ rowNumber }) => rowNumber)
      : [];
  const current =
    previous && !needsComponents
      ? await tx.warehouseIssueSheetLine.findMany({
          where: { issueSheetId: previous.id },
        })
      : [];
  if (previous && current.length)
    await recoverLegacySourceMatches(tx, previous, sourceSystem, current);
  const rows = await mapping.resolveLines(
    tx,
    sourceSystem,
    warehouseId,
    needsComponents
      ? document.lines.filter((line) => line.assembly)
      : document.lines,
    existingRowNumbers,
    current,
  );
  const work = rows.flatMap(({ row, components }) =>
    components.length ? components : [row],
  );
  const alreadyPicked =
    !previous && work.some(({ itemId, orderId }) => itemId && orderId)
      ? await tx.warehouseIssueSheetAllocation.findFirst({
          where: {
            line: {
              issueSheet: { warehouseId, status: 'IN_PROGRESS' },
              OR: work
                .filter(({ itemId, orderId }) => itemId && orderId)
                .map(({ itemId, orderId }) => ({ itemId, orderId })),
            },
          },
          select: { id: true },
        })
      : null;
  const data = {
    warehouseId,
    name: document.number,
    sourceDate: document.date,
    status: 'DRAFT',
    sourceHash,
    canceledBySource: false,
    sourceWarning: alreadyPicked
      ? 'По этому заказу товар уже отобран в другом листе сборки.'
      : null,
    ignoredSourceHash: null,
    sourceConflict: Prisma.DbNull,
  };
  signal?.throwIfAborted();
  const sheet =
    needsComponents && previous
      ? previous
      : previous
        ? await tx.warehouseIssueSheet.update({
            where: { id: previous.id },
            data,
          })
        : await tx.warehouseIssueSheet.create({
            data: {
              ...data,
              externalId: document.id,
              createdByUserId: actor,
            },
          });
  if (previous && !needsComponents) {
    const byId = new Map(current.map((line) => [line.id, line]));
    const retained = new Map(
      rows.flatMap(({ previousRows }) =>
        [...previousRows].map(
          ([number, id]) => [number, byId.get(id)!] as const,
        ),
      ),
    );
    await writeStartedRevision(tx, sheet.id, current, rows, retained);
  } else
    for (const { row, components } of rows) {
      const saved = await tx.warehouseIssueSheetLine.upsert({
        where: {
          issueSheetId_rowNumber: {
            issueSheetId: sheet.id,
            rowNumber: row.rowNumber,
          },
        },
        create: { ...row, issueSheetId: sheet.id },
        update: needsComponents ? {} : row,
      });
      if (components.length)
        await tx.warehouseIssueSheetLine.createMany({
          data: components.map((component) => ({
            ...component,
            issueSheetId: sheet.id,
            kitLineId: saved.id,
          })),
        });
    }
  const result = sheetDto(sheet);
  await transactions.writeAudit(
    tx,
    actor,
    sheet.id,
    previous ? sheetDto(previous) : undefined,
    result,
    previous ? AuditAction.UPDATE : AuditAction.CREATE,
  );
  return result;
}

export async function cancelImportedDocument(
  tx: Prisma.TransactionClient,
  transactions: WarehouseIssueSheetTransactions,
  previous: WarehouseIssueSheet,
  sourceHash: string,
  actor: string,
) {
  const updated = await tx.warehouseIssueSheet.update({
    where: { id: previous.id },
    data: { status: 'CANCELLED', canceledBySource: true, sourceHash },
  });
  const result = sheetDto(updated);
  await transactions.writeAudit(
    tx,
    actor,
    previous.id,
    sheetDto(previous),
    result,
  );
  return result;
}
