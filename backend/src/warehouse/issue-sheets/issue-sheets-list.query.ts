import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { parseSheetFilters } from './issue-sheets-filters.validation';
import { lineProgressSql, sheetDto } from './issue-sheets.model';
import { readRelatedPickedSheets } from './issue-sheets-related-picks';

const and = (clauses: Prisma.Sql[]) => Prisma.join(clauses, ' AND ');

export async function listIssueSheets(prisma: PrismaService, value: unknown) {
  const q = parseSheetFilters(value);
  const clauses = [Prisma.sql`TRUE`];
  if (q.warehouseId)
    clauses.push(Prisma.sql`s.warehouse_id = ${q.warehouseId}`);
  if (q.statuses)
    clauses.push(Prisma.sql`s.status IN (${Prisma.join(q.statuses)})`);
  if (q.createdByUserId)
    clauses.push(Prisma.sql`s.created_by_user_id = ${q.createdByUserId}`);
  if (q.processedByUserId)
    clauses.push(Prisma.sql`s.processed_by_user_id = ${q.processedByUserId}`);
  if (q.sourceFileHash)
    clauses.push(Prisma.sql`s.source_file_hash = ${q.sourceFileHash}`);
  if (q.search) {
    const search = '%' + q.search.replace(/[\\%_]/g, '\\$&') + '%';
    clauses.push(
      Prisma.sql`(s.name ILIKE ${search} OR s.source_file_name ILIKE ${search})`,
    );
  }
  if (q.createdFrom) clauses.push(Prisma.sql`s.created_at >= ${q.createdFrom}`);
  if (q.createdTo) clauses.push(Prisma.sql`s.created_at <= ${q.createdTo}`);
  if (q.processedFrom)
    clauses.push(Prisma.sql`s.processed_at >= ${q.processedFrom}`);
  if (q.processedTo)
    clauses.push(Prisma.sql`s.processed_at <= ${q.processedTo}`);
  for (const [column, id] of [[Prisma.sql`l.item_id`, q.itemId]] as const) {
    if (id !== undefined)
      clauses.push(
        Prisma.sql`EXISTS (SELECT 1 FROM warehouse_issue_sheet_lines l WHERE l.issue_sheet_id = s.id AND ${column} = ${id})`,
      );
  }
  for (const [flag, condition] of [
    [
      q.hasErrors,
      Prisma.sql`(NULLIF(BTRIM(l.error), '') IS NOT NULL OR l.matching_status = 'ERROR'
        OR (l.external_order_id IS NOT NULL AND l.order_id IS NULL))`,
    ],
    [
      q.hasUnmatchedLines,
      Prisma.sql`(l.matching_status <> 'MATCHED' OR l.item_id IS NULL
        OR (l.external_order_id IS NOT NULL AND l.order_id IS NULL)
        OR EXISTS (SELECT 1 FROM warehouse_items i WHERE i.id = l.item_id
          AND (NOT i.is_active OR (l.unit_snapshot IS NOT NULL AND i.unit <> l.unit_snapshot))))`,
    ],
  ] as const) {
    if (flag !== undefined)
      clauses.push(
        Prisma.sql`EXISTS (SELECT 1 FROM warehouse_issue_sheet_lines l WHERE l.issue_sheet_id = s.id AND l.source_assembly IS NULL AND ${condition}) = ${flag}`,
      );
  }
  if (q.hasShortage !== undefined)
    clauses.push(
      Prisma.sql`EXISTS (SELECT 1 FROM (${lineProgressSql}) p WHERE p.issue_sheet_id = s.id AND p.source_assembly IS NULL AND p.quantity > p.issued) = ${q.hasShortage}`,
    );
  const order = {
    createdAt: Prisma.sql`s.created_at`,
    processedAt: Prisma.sql`s.processed_at`,
    name: Prisma.sql`s.name`,
    status: Prisma.sql`s.status`,
  }[q.sortBy];
  const direction = q.sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  return prisma.$transaction(
    async (tx) => {
      const where = and(clauses);
      const [ids, count] = await Promise.all([
        tx.$queryRaw<{ id: bigint }[]>(
          Prisma.sql`SELECT s.id FROM warehouse_issue_sheets s WHERE ${where} ORDER BY ${order} ${direction} NULLS LAST, s.id ${direction} LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`,
        ),
        tx.$queryRaw<{ total: bigint }[]>(
          Prisma.sql`SELECT COUNT(*) AS total FROM warehouse_issue_sheets s WHERE ${where}`,
        ),
      ]);
      const sheets = await tx.warehouseIssueSheet.findMany({
        where: { id: { in: ids.map((r) => r.id) } },
      });
      const progress = ids.length
        ? await tx.$queryRaw<
            {
              issue_sheet_id: bigint;
              collected_quantity: Prisma.Decimal;
              total_quantity: Prisma.Decimal;
              unmapped_line_count: bigint;
            }[]
          >(Prisma.sql`
        SELECT p.issue_sheet_id,
               SUM(p.issued + COALESCE(a.picked, 0)) AS collected_quantity,
               SUM(p.quantity) AS total_quantity,
               COUNT(*) FILTER (WHERE p.item_id IS NULL OR p.matching_status = 'UNMATCHED'
                 OR i.is_active = false OR (p.unit_snapshot IS NOT NULL AND i.unit <> p.unit_snapshot)) AS unmapped_line_count
        FROM (${lineProgressSql}) p
        LEFT JOIN warehouse_items i ON i.id = p.item_id
        LEFT JOIN LATERAL (
          SELECT SUM(quantity) AS picked FROM warehouse_issue_sheet_allocations
          WHERE line_id = p.id
        ) a ON TRUE
        WHERE p.issue_sheet_id IN (${Prisma.join(ids.map(({ id }) => id))})
          AND p.source_assembly IS NULL
        GROUP BY p.issue_sheet_id
      `)
        : [];
      const byId = new Map(sheets.map((s) => [s.id, s]));
      const related = await readRelatedPickedSheets(
        tx,
        ids.map(({ id }) => id),
      );
      const bySheet = new Map(progress.map((row) => [row.issue_sheet_id, row]));
      return {
        items: ids.map(({ id }) => ({
          ...sheetDto(byId.get(id)!),
          relatedPickedSheet: related.get(id) ?? null,
          collectedQuantity:
            bySheet.get(id)?.collected_quantity.toString() ?? '0',
          totalQuantity: bySheet.get(id)?.total_quantity.toString() ?? '0',
          unmappedLineCount: Number(bySheet.get(id)?.unmapped_line_count ?? 0n),
        })),
        total: Number(count[0].total),
        page: q.page,
        limit: q.limit,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
