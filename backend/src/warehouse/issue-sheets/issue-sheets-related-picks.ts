import { Prisma } from '@prisma/client';

export async function readRelatedPickedSheets(
  tx: Prisma.TransactionClient,
  ids: readonly bigint[],
) {
  if (!ids.length) return new Map<bigint, { id: string; name: string }>();
  const rows = await tx.$queryRaw<
    { sheet_id: bigint; id: bigint; name: string }[]
  >`
    SELECT s.id AS sheet_id, related.id, related.name
    FROM warehouse_issue_sheets s
    JOIN LATERAL (
      SELECT other.id, other.name
      FROM warehouse_issue_sheet_lines incoming
      JOIN warehouse_issue_sheet_lines picked
        ON picked.item_id = incoming.item_id AND picked.order_id = incoming.order_id
      JOIN warehouse_issue_sheet_allocations a ON a.line_id = picked.id
      JOIN warehouse_issue_sheets other ON other.id = picked.issue_sheet_id
      WHERE incoming.issue_sheet_id = s.id
        AND incoming.matching_status = 'MATCHED' AND incoming.source_assembly IS NULL
        AND other.id <> s.id AND other.warehouse_id = s.warehouse_id
        AND other.status = 'IN_PROGRESS'
      ORDER BY a.id LIMIT 1
    ) related ON TRUE
    WHERE s.id IN (${Prisma.join(ids)}) AND s.status IN ('DRAFT', 'READY', 'IN_PROGRESS')
  `;
  return new Map(
    rows.map((row) => [row.sheet_id, { id: String(row.id), name: row.name }]),
  );
}
