import { OneCIssueSheetDocumentService } from './one-c-issue-sheet-document.service';
import { issueSheetConflictChanges } from './issue-sheets-conflict-changes';
import { recoverLegacySourceMatches } from './issue-sheets-source-matches';
import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { parseWarehouseId } from '../catalog/catalog.validation';
import { WarehouseNotificationsService } from '../warehouse-notifications.service';
import { sheetConflict, sheetDto } from './issue-sheets.model';
import {
  assertConflictOwner,
  readSourceConflict,
} from './issue-sheets-source-conflict';
import {
  lockIssueSheet,
  WarehouseIssueSheetTransactions,
} from './issue-sheets-transaction.service';

const leaseDuration = 30_000;

@Injectable()
export class WarehouseIssueSheetConflictService {
  constructor(
    private readonly transactions: WarehouseIssueSheetTransactions,
    private readonly documents: OneCIssueSheetDocumentService,
    private readonly notifications: WarehouseNotificationsService,
  ) {}

  open(value: string, actor: string, revision?: string) {
    return this.transactions.run(actor, async (tx) => {
      const sheet = await lockIssueSheet(tx, parseWarehouseId(value));
      const conflict = readSourceConflict(sheet);
      if (!conflict || (revision && revision !== conflict.revision))
        sheetConflict(
          'WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED',
          'Пришла новая редакция. Откройте конфликт заново.',
        );
      assertConflictOwner(sheet, actor);
      const rows = await tx.warehouseIssueSheetLine.findMany({
        where: { issueSheetId: sheet.id },
        include: { order: { select: { number: true } } },
        orderBy: { rowNumber: 'asc' },
      });
      await recoverLegacySourceMatches(tx, sheet, conflict.sourceSystem, rows);
      const changes = issueSheetConflictChanges(conflict.document, rows);
      const expiresAt = Date.now() + leaseDuration;
      await tx.warehouseIssueSheet.update({
        where: { id: sheet.id },
        data: { sourceConflict: { ...conflict, owner: actor, expiresAt } },
      });
      return {
        revision: conflict.revision,
        document: conflict.document,
        expiresAt,
        blockers: conflict.blockers ?? [],
        changes,
      };
    });
  }

  resolve(
    value: string,
    actor: string,
    revision: string,
    decision: 'KEEP' | 'ACCEPT_CANCEL' | 'ACCEPT',
    reason?: string,
  ) {
    return this.transactions.run(actor, async (tx) => {
      const sheet = await lockIssueSheet(tx, parseWarehouseId(value));
      const conflict = readSourceConflict(sheet);
      if (!conflict || revision !== conflict.revision)
        sheetConflict(
          'WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED',
          'Пришла новая редакция. Откройте конфликт заново.',
        );
      assertConflictOwner(sheet, actor);
      if (conflict.owner !== actor || (conflict.expiresAt ?? 0) <= Date.now())
        sheetConflict(
          'WAREHOUSE_ISSUE_SHEET_CONFLICT_LEASE_EXPIRED',
          'Откройте конфликт заново.',
        );
      if (decision === 'ACCEPT') {
        if (conflict.document.status !== 'POSTED')
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_CONFLICT_DECISION',
            'Выберите принятие отмены листа.',
          );
        const applied = await this.documents.applyStartedRevision(
          tx,
          sheet,
          revision,
          conflict.document,
          conflict.sourceSystem,
          actor,
        );
        if ('sheet' in applied) {
          await this.notifications.issueSheetConflict(tx, sheet, false);
          return applied.sheet;
        }
        throw new ConflictException({
          code: 'WAREHOUSE_ISSUE_SHEET_RETURN_REQUIRED',
          message: applied.mappingError
            ? 'Проверьте сопоставления новой редакции.'
            : 'Верните указанные количества на полки перед принятием редакции.',
          blockers: applied.blockers,
        });
      }
      if (decision === 'ACCEPT_CANCEL') {
        if (conflict.document.status !== 'CANCELED')
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_CONFLICT_DECISION',
            'В этой редакции лист не отменён.',
          );
        if (
          await tx.warehouseIssue.count({
            where: { issueSheetLine: { issueSheetId: sheet.id } },
          })
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_CANCEL_AFTER_ISSUE',
            'По листу уже была выдача. Принять отмену 1С нельзя.',
          );
        if (
          await tx.warehouseIssueSheetAllocation.count({
            where: { line: { issueSheetId: sheet.id } },
          })
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_RETURN_REQUIRED',
            'Верните собранный товар на полки перед отменой листа.',
          );
      } else if (
        !reason?.trim() ||
        reason.length > 4000 ||
        reason.includes('\0')
      ) {
        sheetConflict(
          'WAREHOUSE_ISSUE_SHEET_CONFLICT_REASON',
          'Укажите обоснование сохранения текущего листа.',
        );
      }
      const updated = await tx.warehouseIssueSheet.update({
        where: { id: sheet.id },
        data: {
          sourceConflict: Prisma.DbNull,
          ...(decision === 'KEEP'
            ? { ignoredSourceHash: revision }
            : {
                status: 'CANCELLED',
                canceledBySource: true,
                sourceHash: revision,
                ignoredSourceHash: null,
              }),
        },
      });
      await this.transactions.writeAudit(tx, actor, sheet.id, sheetDto(sheet), {
        decision,
        reason: reason?.trim(),
        revision,
        sheet: sheetDto(updated),
      });
      await this.notifications.issueSheetConflict(tx, sheet, false);
      return sheetDto(updated);
    });
  }
}
