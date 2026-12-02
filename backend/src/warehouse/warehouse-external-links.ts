import type { Prisma } from '@prisma/client';
import {
  externalOneCUuid,
  normalizeWarehouseExternalId,
} from './warehouse-external-identity';

export function findWarehouseExternalLinks(
  tx: Prisma.TransactionClient,
  sourceCode: string,
  externalId: string,
) {
  const normalized = normalizeWarehouseExternalId(externalId);
  const caseInsensitive = externalOneCUuid.test(externalId);
  return tx.$queryRaw<{ warehouseId: bigint; isActive: boolean }[]>`
    SELECT link.warehouse_id AS "warehouseId", w.is_active AS "isActive"
    FROM warehouse_external_warehouses link JOIN warehouses w ON w.id=link.warehouse_id
    WHERE (${caseInsensitive} OR link.source_system=${sourceCode})
      AND CASE WHEN ${caseInsensitive} THEN lower(link.external_id)=${normalized}
               ELSE link.external_id=${externalId} END
    FOR SHARE OF link, w`;
}
