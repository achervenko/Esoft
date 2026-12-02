import { stockError } from '../stock/stock.errors';
import { stockId, stockQuantity } from '../stock/stock.validation';
import { sheetRecord } from './issue-sheets.validation';

export function parseSheetAllocations(
  value: unknown,
  action: 'RETURN' | 'CREDIT',
) {
  const list = value;
  if (!Array.isArray(list) || !list.length)
    stockError(
      400,
      `WAREHOUSE_ISSUE_SHEET_${action}_ALLOCATIONS_INVALID`,
      'Укажите закрепления.',
    );
  const requested = (list as unknown[])
    .map((value) => {
      const row = sheetRecord(value, ['allocationId', 'quantity']);
      return {
        id: stockId(row.allocationId, 'allocationId'),
        quantity: stockQuantity(row.quantity),
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (new Set(requested.map(({ id }) => id)).size !== requested.length)
    stockError(
      400,
      `WAREHOUSE_ISSUE_SHEET_${action}_ALLOCATIONS_INVALID`,
      'Закрепление указано повторно.',
    );

  return requested;
}
