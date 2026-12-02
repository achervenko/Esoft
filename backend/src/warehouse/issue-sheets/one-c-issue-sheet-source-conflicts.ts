import type { Prisma, WarehouseIssueSheet } from '@prisma/client';
import { readSourceConflict } from './issue-sheets-source-conflict';
import type { WarehouseIssueSheetTransactions } from './issue-sheets-transaction.service';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';

export async function recordConflict(
  tx: Prisma.TransactionClient,
  transactions: WarehouseIssueSheetTransactions,
  sheet: WarehouseIssueSheet,
  revision: string,
  document: ReturnType<typeof parseOneCIssueSheetDocument>,
  sourceSystem: string,
  actor: string,
  blockers: { lineId: string; picked: string; returnQuantity: string }[] = [],
) {
  if (readSourceConflict(sheet)?.revision === revision) return;
  await tx.warehouseIssueSheet.update({
    where: { id: sheet.id },
    data: { sourceConflict: { revision, document, sourceSystem, blockers } },
  });
  await transactions.writeAudit(tx, actor, sheet.id, null, {
    sourceConflict: revision,
  });
}
