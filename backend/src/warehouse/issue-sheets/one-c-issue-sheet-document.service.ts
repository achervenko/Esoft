import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, type WarehouseIssueSheet } from '@prisma/client';
import {
  cancelImportedDocument,
  writeImportedDocument,
} from './one-c-issue-sheet-document-write';
import { applyStartedRevision } from './one-c-issue-sheet-started-revision';
import { recordConflict } from './one-c-issue-sheet-source-conflicts';
import { issueSheetDocumentHash } from './issue-sheets-source-matches';
import { WarehouseIssueSheetLinesService } from './issue-sheets-lines.service';
import { sheetConflict, sheetDto } from './issue-sheets.model';
import {
  lockIssueSheet,
  WarehouseIssueSheetTransactions,
} from './issue-sheets-transaction.service';
import { OneCIssueSheetMappingService } from './one-c-issue-sheet-mapping.service';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';
import { WarehouseNotificationsService } from '../warehouse-notifications.service';

@Injectable()
export class OneCIssueSheetDocumentService {
  constructor(
    private readonly transactions: WarehouseIssueSheetTransactions,
    private readonly lines: WarehouseIssueSheetLinesService,
    private readonly mapping: OneCIssueSheetMappingService,
    private readonly notifications: WarehouseNotificationsService,
  ) {}

  async importDocument(
    document: ReturnType<typeof parseOneCIssueSheetDocument>,
    sourceSystem: string,
    actor: string,
    signal?: AbortSignal,
  ) {
    const canceled = document.status === 'CANCELED';
    if (!canceled && (document.status !== 'POSTED' || !document.lines.length))
      sheetConflict(
        'WAREHOUSE_ISSUE_SHEET_SOURCE_STATE',
        'Ожидается проведённый лист со строками.',
      );
    const warehouseIds = new Set(
      document.lines.map((line) => line.warehouseId),
    );
    if (!canceled && warehouseIds.size !== 1)
      sheetConflict(
        'WAREHOUSE_ISSUE_SHEET_SOURCE_WAREHOUSE',
        'Лист 1С должен относиться к одному складу.',
      );
    const sourceHash = issueSheetDocumentHash(document);

    const result = await this.transactions.run(
      actor,
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'warehouse:issue-sheet:' + document.id}, 0))`;
        const existing = await tx.warehouseIssueSheet.findUnique({
          where: { externalId: document.id },
        });
        const previous = existing
          ? await lockIssueSheet(tx, existing.id)
          : null;
        signal?.throwIfAborted();
        if (
          previous?.sourceConflict &&
          (previous.sourceHash === sourceHash ||
            previous.ignoredSourceHash === sourceHash)
        ) {
          const updated = await tx.warehouseIssueSheet.update({
            where: { id: previous.id },
            data: { sourceConflict: Prisma.DbNull },
          });
          return sheetDto(updated);
        }
        if (previous?.ignoredSourceHash === sourceHash)
          return sheetDto(previous);
        const needsComponents =
          previous?.sourceHash === sourceHash &&
          previous.status === 'DRAFT' &&
          document.lines.some((line) => line.assembly) &&
          !(await tx.warehouseIssueSheetLine.count({
            where: { issueSheetId: previous.id, kitLineId: { not: null } },
          }));
        if (previous?.sourceHash === sourceHash && !needsComponents) {
          await this.lines.restoreMissingOrders(tx, previous, actor);
          return sheetDto(previous);
        }
        const issued =
          previous &&
          (await tx.warehouseIssue.count({
            where: { issueSheetLine: { issueSheetId: previous.id } },
          }));
        if (previous && issued) {
          await this.notifications.issueSheetChangedAfterIssue(
            tx,
            previous,
            sourceHash,
            canceled,
          );
          const saved = await tx.warehouseIssueSheet.update({
            where: { id: previous.id },
            data: {
              ignoredSourceHash: sourceHash,
              sourceConflict: Prisma.DbNull,
            },
          });
          await this.transactions.writeAudit(
            tx,
            actor,
            previous.id,
            sheetDto(previous),
            {
              decision: 'KEEP_AFTER_ISSUE',
              revision: sourceHash,
              canceled,
              sheet: sheetDto(saved),
            },
          );
          return sheetDto(saved);
        }
        const hasWarehouseActivity =
          previous &&
          (canceled || previous.status === 'IN_PROGRESS') &&
          (await tx.warehouseIssueSheetAllocation.count({
            where: { line: { issueSheetId: previous.id } },
          }));
        if (
          previous?.status === 'IN_PROGRESS' &&
          (hasWarehouseActivity || previous.sourceConflict)
        ) {
          if (!canceled && !previous.sourceConflict) {
            const applied = await this.applyStartedRevision(
              tx,
              previous,
              sourceHash,
              document,
              sourceSystem,
              actor,
            );
            if ('sheet' in applied) return applied.sheet;
            await recordConflict(
              tx,
              this.transactions,
              previous,
              sourceHash,
              document,
              sourceSystem,
              actor,
              applied.blockers,
            );
            return 'SOURCE_CONFLICT' as const;
          }

          await recordConflict(
            tx,
            this.transactions,
            previous,
            sourceHash,
            document,
            sourceSystem,
            actor,
          );
          return 'SOURCE_CONFLICT' as const;
        }
        if (canceled) {
          if (!previous || previous.status === 'CANCELLED') return null;
          if (
            hasWarehouseActivity ||
            !['DRAFT', 'READY', 'IN_PROGRESS'].includes(previous.status)
          )
            sheetConflict(
              'WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT',
              '1С отменила лист, по которому есть складские операции или завершена выдача.',
            );
          return cancelImportedDocument(
            tx,
            this.transactions,
            previous,
            sourceHash,
            actor,
          );
        }
        if (
          previous &&
          !['DRAFT', 'READY'].includes(previous.status) &&
          !(previous.status === 'IN_PROGRESS' && !hasWarehouseActivity) &&
          !(previous.status === 'CANCELLED' && previous.canceledBySource)
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT',
            'Лист уже обрабатывается или закрыт.',
          );
        return writeImportedDocument(
          tx,
          this.transactions,
          this.mapping,
          previous,
          needsComponents,
          sourceHash,
          document,
          sourceSystem,
          actor,
          signal,
        );
      },
      sourceSystem,
    );
    if (result === 'SOURCE_CONFLICT')
      throw new ConflictException({
        code: 'WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT',
        message: 'Получена новая редакция начатого листа. Требуется разбор.',
        recorded: true,
      });
    return result;
  }

  async applyStartedRevision(
    tx: Prisma.TransactionClient,
    sheet: WarehouseIssueSheet,
    revision: string,
    document: ReturnType<typeof parseOneCIssueSheetDocument>,
    sourceSystem: string,
    actor: string,
  ) {
    return applyStartedRevision(
      tx,
      this.transactions,
      this.mapping,
      sheet,
      revision,
      document,
      sourceSystem,
      actor,
    );
  }
}
