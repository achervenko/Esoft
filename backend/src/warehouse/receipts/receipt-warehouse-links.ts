import type { Tx } from './receipts.policy';

import {
  externalOneCUuid,
  normalizeWarehouseExternalId,
} from '../warehouse-external-identity';
export {
  externalOneCUuid,
  normalizeWarehouseExternalId as receiptWarehouseExternalId,
} from '../warehouse-external-identity';
export { findWarehouseExternalLinks as findReceiptWarehouseLinks } from '../warehouse-external-links';

export async function lockReceiptWarehouseLink(
  tx: Tx,
  sourceCode: string,
  externalId: string,
) {
  const key = JSON.stringify([
    'warehouse:warehouse-link',
    externalOneCUuid.test(externalId) ? 'ONE_C' : sourceCode,
    normalizeWarehouseExternalId(externalId),
  ]);
  await tx.$queryRaw`
    SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))
  `;
}
