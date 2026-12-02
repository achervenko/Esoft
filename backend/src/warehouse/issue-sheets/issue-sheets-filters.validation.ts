import { parseWarehouseId } from '../catalog/catalog.validation';
import { MATCHING_STATUSES, SHEET_STATUSES } from './issue-sheets.model';
import {
  boolean,
  date,
  enumList,
  enumValue,
  integer,
  invalid,
  sha256,
  sheetRecord,
  text,
} from './issue-sheets.validation';

export function parseSheetFilters(value: unknown) {
  const q = sheetRecord(value ?? {}, [
    'warehouseId',
    'statuses',
    'createdByUserId',
    'processedByUserId',
    'itemId',
    'hasErrors',
    'hasUnmatchedLines',
    'hasShortage',
    'sourceFileHash',
    'createdFrom',
    'createdTo',
    'processedFrom',
    'processedTo',
    'search',
    'sortBy',
    'sortOrder',
    'page',
    'limit',
  ]);
  const result = {
    warehouseId:
      q.warehouseId === undefined ? undefined : parseWarehouseId(q.warehouseId),
    statuses:
      q.statuses === undefined
        ? undefined
        : enumList(q.statuses, SHEET_STATUSES),
    createdByUserId:
      q.createdByUserId === undefined
        ? undefined
        : text(q.createdByUserId, 255)!,
    processedByUserId:
      q.processedByUserId === undefined
        ? undefined
        : text(q.processedByUserId, 255)!,
    itemId: q.itemId === undefined ? undefined : parseWarehouseId(q.itemId),
    hasErrors: q.hasErrors === undefined ? undefined : boolean(q.hasErrors),
    hasUnmatchedLines:
      q.hasUnmatchedLines === undefined
        ? undefined
        : boolean(q.hasUnmatchedLines),
    hasShortage:
      q.hasShortage === undefined ? undefined : boolean(q.hasShortage),
    sourceFileHash:
      q.sourceFileHash === undefined ? undefined : sha256(q.sourceFileHash),
    createdFrom: q.createdFrom === undefined ? undefined : date(q.createdFrom),
    createdTo: q.createdTo === undefined ? undefined : date(q.createdTo),
    processedFrom:
      q.processedFrom === undefined ? undefined : date(q.processedFrom),
    processedTo: q.processedTo === undefined ? undefined : date(q.processedTo),
    search:
      q.search === undefined
        ? undefined
        : (text(q.search, 255, true) ?? undefined),
    sortBy: enumValue(
      q.sortBy,
      ['createdAt', 'processedAt', 'name', 'status'],
      'createdAt',
    ),
    sortOrder: enumValue(q.sortOrder, ['asc', 'desc'], 'desc'),
    page: integer(q.page, 1, 1000000),
    limit: integer(q.limit, 50, 100),
  };
  for (const [from, to] of [
    [result.createdFrom, result.createdTo],
    [result.processedFrom, result.processedTo],
  ])
    if (from && to && from > to) invalid('Начало диапазона позже окончания.');
  return result;
}
export function parseLineFilters(value: unknown) {
  const q = sheetRecord(value ?? {}, [
    'matchingStatuses',
    'itemId',
    'storageLocationId',
    'hasError',
    'executionState',
    'rowFrom',
    'rowTo',
    'sortBy',
    'sortOrder',
    'page',
    'limit',
  ]);
  const result = {
    matchingStatuses:
      q.matchingStatuses === undefined
        ? undefined
        : enumList(q.matchingStatuses, MATCHING_STATUSES),
    itemId: q.itemId === undefined ? undefined : parseWarehouseId(q.itemId),
    storageLocationId:
      q.storageLocationId === undefined
        ? undefined
        : parseWarehouseId(q.storageLocationId),
    hasError: q.hasError === undefined ? undefined : boolean(q.hasError),
    executionState: enumValue(
      q.executionState,
      ['NOT_STARTED', 'PARTIAL', 'COMPLETED', 'ALL'],
      'ALL',
    ),
    rowFrom: q.rowFrom === undefined ? undefined : integer(q.rowFrom),
    rowTo: q.rowTo === undefined ? undefined : integer(q.rowTo),
    sortBy: enumValue(q.sortBy, ['rowNumber', 'quantity'], 'rowNumber'),
    sortOrder: enumValue(q.sortOrder, ['asc', 'desc'], 'asc'),
    page: integer(q.page, 1, 1000000),
    limit: integer(q.limit, 50, 100),
  };
  if (result.rowFrom && result.rowTo && result.rowFrom > result.rowTo)
    invalid('Начало диапазона позже окончания.');
  return result;
}
