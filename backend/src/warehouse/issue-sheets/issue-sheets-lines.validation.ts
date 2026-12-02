import type { Prisma } from '@prisma/client';
import { parseWarehouseId } from '../catalog/catalog.validation';
import { stockQuantity } from '../stock/stock.validation';
import { MATCHING_STATUSES } from './issue-sheets.model';
import {
  enumValue,
  integer,
  invalid,
  sha256,
  sheetRecord,
  text,
} from './issue-sheets.validation';

export function parseCreateSheet(value: unknown) {
  const body = sheetRecord(value, [
    'warehouseId',
    'name',
    'sourceFileName',
    'sourceFileHash',
  ]);
  const name = text(body.name, 255)!;
  const sourceFileName =
    body.sourceFileName === undefined
      ? null
      : text(body.sourceFileName, 255, true);
  const hash =
    body.sourceFileHash === undefined
      ? null
      : text(body.sourceFileHash, 64, true);
  return {
    warehouseId: parseWarehouseId(body.warehouseId),
    name,
    sourceFileName,
    sourceFileHash: hash === null ? null : sha256(hash),
  };
}
const businessFields = [
  'itemId',
  'storageLocationId',
  'quantity',
  'unitSnapshot',
  'matchingStatus',
  'error',
] as const;
const sourceLimits = {
  sourceArticle: 100,
  sourceName: 255,
  sourceLocation: 255,
};
export type SheetLineInput = {
  itemId?: bigint | null;
  storageLocationId?: bigint | null;
  quantity?: Prisma.Decimal;
  unitSnapshot?: string | null;
  matchingStatus?: string;
  error?: string | null;
  sourceArticle?: string | null;
  sourceName?: string | null;
  sourceLocation?: string | null;
  rowNumber?: number;
};
export function parseSheetLine(value: unknown, create: boolean) {
  const body = sheetRecord(
    value,
    create
      ? [...businessFields, ...Object.keys(sourceLimits), 'rowNumber']
      : businessFields,
  );
  if (!Object.keys(body).length) invalid('Укажите поля строки.');
  const data: SheetLineInput = {};
  for (const key of ['itemId', 'storageLocationId'] as const) {
    if (key in body)
      data[key] = body[key] === null ? null : parseWarehouseId(body[key]);
  }
  if (create || 'quantity' in body)
    data.quantity = stockQuantity(body.quantity);
  if (create || 'matchingStatus' in body)
    data.matchingStatus = enumValue(
      body.matchingStatus,
      MATCHING_STATUSES,
      create ? 'UNMATCHED' : undefined,
    );
  for (const [key, max] of Object.entries({
    unitSnapshot: 50,
    error: 4000,
    ...(create ? sourceLimits : {}),
  })) {
    if (key in body)
      data[key as keyof typeof sourceLimits | 'unitSnapshot' | 'error'] = text(
        body[key],
        max,
        true,
      );
  }
  if (create) data.rowNumber = integer(body.rowNumber);
  return data;
}
