import { ConflictException } from '@nestjs/common';
import type { WarehouseIssueSheet } from '@prisma/client';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';
import { sheetConflict } from './issue-sheets.model';

type SourceConflict = {
  revision: string;
  sourceSystem: string;
  document: ReturnType<typeof parseOneCIssueSheetDocument>;
  blockers?: { lineId: string; picked: string; returnQuantity: string }[];
  owner?: string;
  expiresAt?: number;
};

export function readSourceConflict(
  sheet: Pick<WarehouseIssueSheet, 'sourceConflict'>,
) {
  return sheet.sourceConflict as SourceConflict | null;
}

export function assertConflictOwner(sheet: WarehouseIssueSheet, actor: string) {
  const conflict = readSourceConflict(sheet);
  if (
    conflict?.owner &&
    conflict.owner !== actor &&
    (conflict.expiresAt ?? 0) > Date.now()
  )
    sheetConflict(
      'WAREHOUSE_ISSUE_SHEET_CONFLICT_BUSY',
      'Другой кладовщик разбирает конфликт этого листа.',
    );
}

export function assertSourceConflictWorkAccess(
  sheet: WarehouseIssueSheet,
  actor: string,
) {
  const conflict = readSourceConflict(sheet);
  if (!conflict) return;
  assertConflictOwner(sheet, actor);
  if (conflict.owner !== actor || (conflict.expiresAt ?? 0) <= Date.now())
    sheetConflict(
      'WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED',
      'Откройте актуальную редакцию конфликта.',
    );
}

export function assertNoSourceConflict(sheet: WarehouseIssueSheet) {
  const conflict = readSourceConflict(sheet);
  if (conflict?.blockers?.length)
    throw new ConflictException({
      code: 'WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT',
      message:
        'В новой редакции собрано больше требуемого по отдельным строкам. Проверьте количества к возврату.',
      blockers: conflict.blockers,
    });
  if (conflict)
    sheetConflict(
      'WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT',
      'Сначала разберите новую редакцию листа.',
    );
}
