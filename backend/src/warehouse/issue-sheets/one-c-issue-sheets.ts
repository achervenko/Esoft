import { IntegrationFailure } from '../../integrations/integration-errors';
import {
  invoiceTimestamp,
  validateInvoicePage,
} from '../../integrations/one-c-document-pages.validation';
import {
  externalOneCUuid,
  normalizeWarehouseExternalId,
} from '../warehouse-external-identity';
import { Prisma } from '@prisma/client';

function invalid(): never {
  throw new IntegrationFailure('ONE_C_ISSUE_SHEETS_RESPONSE_INVALID', false);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, optional = false) {
  if (optional && (value == null || value === '')) return '';
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    value.includes('\0')
  )
    invalid();
  return value.trim();
}

function uuid(value: unknown) {
  const id = text(value, 36);
  if (
    !externalOneCUuid.test(id) ||
    id === '00000000-0000-0000-0000-000000000000'
  )
    invalid();
  return normalizeWarehouseExternalId(id);
}

function quantity(value: unknown) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 99999999999.999
  )
    invalid();
  const decimal = new Prisma.Decimal(value);
  if (decimal.decimalPlaces() > 3) invalid();
  return decimal;
}

function assembly(value: unknown, kits: Prisma.Decimal) {
  const row = record(value);
  if (
    !invoiceTimestamp(row.date) ||
    !Array.isArray(row.components) ||
    !row.components.length
  )
    invalid();
  return {
    id: uuid(row.id),
    number: text(row.number, 255),
    date: row.date,
    components: row.components.map((value: unknown) => {
      const component = record(value);
      const perKit = quantity(component.quantity_per_kit);
      const required = perKit.times(kits);
      if (required.gt('99999999999.999') || required.decimalPlaces() > 3)
        invalid();
      return {
        itemId: uuid(component.item_id),
        itemArticle: text(component.item_article, 100, true),
        itemName: text(component.item_name, 255),
        unit: text(component.item_unit, 50),
        quantityPerKit: perKit.toString(),
        quantity: required.toString(),
      };
    }),
  };
}

function line(value: unknown) {
  const row = record(value);
  const rowNumber = row.row_no;
  if (
    typeof rowNumber !== 'number' ||
    !Number.isInteger(rowNumber) ||
    rowNumber < 1 ||
    rowNumber > 2147483647
  )
    invalid();
  const decimal = quantity(row.quantity);
  return {
    rowNumber,
    warehouseId: uuid(row.warehouse_id),
    warehouseName: text(row.warehouse_name, 255),
    itemId: uuid(row.item_id),
    itemArticle: text(row.item_article, 100, true),
    itemName: text(row.item_name, 255),
    unit: text(row.item_unit, 50),
    itemType: text(row.item_type, 50),
    quantity: decimal.toString(),
    ...(row.assembly === undefined || row.assembly === ''
      ? {}
      : { assembly: assembly(row.assembly, decimal) }),
    orderId:
      row.order_id == null || row.order_id === '' ? null : uuid(row.order_id),
    orderNumber: text(row.order_number, 255, true),
  };
}

export function parseOneCIssueSheetDocument(value: unknown) {
  const row = record(value);
  if (!invoiceTimestamp(row.date) || !Array.isArray(row.lines)) invalid();
  const lines = row.lines.map(line);
  if (new Set(lines.map(({ rowNumber }) => rowNumber)).size !== lines.length)
    invalid();
  return {
    id: uuid(row.id),
    number: text(row.number, 255),
    date: row.date,
    status: text(row.status, 50),
    lines,
  };
}

export function parseOneCIssueSheetPage(value: unknown, expectedStart: number) {
  const { total, data } = validateInvoicePage(value, expectedStart);
  return {
    total,
    documents: data.map((entry, index) => {
      const raw = entry as Prisma.InputJsonValue | null;
      const row =
        raw && typeof raw === 'object' && !Array.isArray(raw)
          ? (raw as Prisma.InputJsonObject)
          : null;
      const externalId =
        typeof row?.id === 'string' && externalOneCUuid.test(row.id)
          ? normalizeWarehouseExternalId(row.id)
          : null;
      return {
        id: externalId ?? `invalid:${expectedStart + index}`,
        externalId,
        number: typeof row?.number === 'string' ? row.number : '',
        raw,
      };
    }),
  };
}
