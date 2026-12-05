import {
  assertConflictOwner,
  readSourceConflict,
} from './issue-sheets-source-conflict';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { parseWarehouseId } from '../catalog/catalog.validation';
import { readRelatedPickedSheets } from './issue-sheets-related-picks';
import { readIssueSheetTotals } from './issue-sheets-totals';
import { lineProgressSql, sheetDto, sheetNotFound } from './issue-sheets.model';
import { listIssueSheets } from './issue-sheets-list.query';
import { listIssueSheetLines } from './issue-sheets-lines.query';

export type ProgressRow = {
  id: bigint;
  quantity: Prisma.Decimal;
  issued: Prisma.Decimal;
};
export async function getLineProgress(
  tx: Prisma.TransactionClient,
  sheetId: bigint,
) {
  return tx.$queryRaw<ProgressRow[]>(
    Prisma.sql`SELECT id, quantity, issued FROM (${lineProgressSql}) p WHERE issue_sheet_id = ${sheetId} AND source_assembly IS NULL`,
  );
}
export async function findSheet(tx: Prisma.TransactionClient, id: bigint) {
  const sheet = await tx.warehouseIssueSheet.findUnique({ where: { id } });
  if (!sheet) sheetNotFound();
  return sheet;
}

@Injectable()
export class WarehouseIssueSheetsQueryService {
  constructor(private readonly prisma: PrismaService) {}
  async findOne(value: string, actor?: string) {
    const sheet = await findSheet(this.prisma, parseWarehouseId(value));
    if (actor) assertConflictOwner(sheet, actor);
    const [availability] = ['DRAFT', 'READY', 'IN_PROGRESS'].includes(
      sheet.status,
    )
      ? await this.prisma.$queryRaw<{ revision: string | null }[]>`
        SELECT md5(string_agg(l.id::text || ':' || i.is_active::text || ':' || i.unit, ',' ORDER BY l.id)) AS revision
        FROM warehouse_issue_sheet_lines l
        JOIN warehouse_items i ON i.id = l.item_id
        WHERE l.issue_sheet_id = ${sheet.id} AND
          (NOT i.is_active OR (l.unit_snapshot IS NOT NULL AND i.unit <> l.unit_snapshot))
      `
      : [];
    const related = await readRelatedPickedSheets(this.prisma, [sheet.id]);
    return {
      ...sheetDto(sheet),
      conflictRevision: readSourceConflict(sheet)?.revision ?? null,
      itemAvailabilityRevision: availability?.revision ?? null,
      relatedPickedSheet: related.get(sheet.id) ?? null,
    };
  }
  async list(value: unknown) {
    return listIssueSheets(this.prisma, value);
  }
  totals(value: string, actor: string) {
    const id = parseWarehouseId(value);
    return this.prisma.$transaction(
      async (tx) => {
        const sheet = await findSheet(tx, id);
        assertConflictOwner(sheet, actor);
        return readIssueSheetTotals(tx, sheet);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async lines(sheetValue: string, value: unknown, actor?: string) {
    return listIssueSheetLines(
      this.prisma,
      findSheet,
      sheetValue,
      value,
      actor,
    );
  }
}
