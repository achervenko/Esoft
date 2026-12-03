import { Injectable } from '@nestjs/common';
import { Prisma, type WarehouseIssueSheetLine } from '@prisma/client';
import { WarehouseCatalogExternalLinksService } from '../catalog/catalog-external-links.service';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import { findWarehouseExternalLinks } from '../warehouse-external-links';
import { WarehouseIssueSheetLinesService } from './issue-sheets-lines.service';
import { sheetConflict } from './issue-sheets.model';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';
import { matchIssueSheetSourceLines } from './issue-sheets-source-matches';

export type ImportRow = Omit<
  Prisma.WarehouseIssueSheetLineUncheckedCreateInput,
  'issueSheetId' | 'quantity'
> & { quantity: string };

@Injectable()
export class OneCIssueSheetMappingService {
  constructor(
    private readonly lines: WarehouseIssueSheetLinesService,
    private readonly catalog: WarehouseCatalogExternalLinksService,
  ) {}

  async resolveWarehouse(
    tx: Prisma.TransactionClient,
    sourceSystem: string,
    externalId: string,
  ) {
    const links = await findWarehouseExternalLinks(
      tx,
      sourceSystem,
      externalId,
    );
    const activeWarehouses = new Set(
      links.filter((link) => link.isActive).map((link) => link.warehouseId),
    );
    const warehouseId = [...activeWarehouses][0];
    if (warehouseId === undefined)
      sheetConflict(
        'WAREHOUSE_ISSUE_SHEET_WAREHOUSE_UNMAPPED',
        'Для склада листа 1С нет активного сопоставления.',
      );
    if (activeWarehouses.size !== 1)
      sheetConflict(
        'WAREHOUSE_ISSUE_SHEET_SOURCE_WAREHOUSE',
        'Сопоставьте склад листа 1С.',
      );
    await lockWarehouse(tx, warehouseId, true);

    return warehouseId;
  }

  async resolveLines(
    tx: Prisma.TransactionClient,
    sourceSystem: string,
    warehouseId: bigint,
    lines: ReturnType<typeof parseOneCIssueSheetDocument>['lines'],
    existingRowNumbers: readonly number[] = [],
    current: WarehouseIssueSheetLine[] = [],
  ) {
    const matches = matchIssueSheetSourceLines(lines, current);
    const rows: {
      row: ImportRow;
      components: ImportRow[];
      previousRows: Map<number, bigint>;
    }[] = [];
    const resolveItem = async (
      externalItemId: string,
      previous?: WarehouseIssueSheetLine,
    ) => {
      if (previous?.manualItemMatch && previous.itemId)
        return { itemId: previous.itemId, manualItemMatch: true };
      const link = await this.catalog.find(tx, {
        sourceSystem,
        externalId: externalItemId,
      });
      return {
        itemId: link ? BigInt(link.itemId) : null,
        manualItemMatch: false,
      };
    };
    const occupied = new Set([
      ...existingRowNumbers,
      ...lines.map(({ rowNumber }) => rowNumber),
    ]);
    let componentRow = 1;
    for (const line of lines) {
      const previous = matches.get(line);
      const previousRows = new Map<number, bigint>();
      if (previous) previousRows.set(line.rowNumber, previous.id);
      const { itemId, manualItemMatch } = line.assembly
        ? { itemId: null, manualItemMatch: false }
        : await resolveItem(line.itemId, previous);
      const order = line.orderId
        ? await tx.customerOrder.findUnique({
            where: { externalId: line.orderId },
            select: { id: true },
          })
        : null;
      const error =
        itemId || line.assembly ? null : 'Номенклатура 1С не сопоставлена.';
      const data = { itemId, unitSnapshot: line.unit };
      if (itemId) await this.lines.validateReferences(tx, data, warehouseId);
      const sourceAssembly = line.assembly
        ? {
            ...line.assembly,
            components: await Promise.all(
              line.assembly.components.map(async (component) => {
                const match = await resolveItem(
                  component.itemId,
                  matches.get(component),
                );
                return {
                  ...component,
                  warehouseItemId: match.itemId?.toString() ?? null,
                  error: match.itemId
                    ? null
                    : 'Номенклатура 1С не сопоставлена.',
                };
              }),
            ),
          }
        : null;
      const components: ImportRow[] = [];
      if (sourceAssembly)
        for (const [index, component] of sourceAssembly.components.entries()) {
          while (occupied.has(componentRow)) componentRow++;
          const itemId = component.warehouseItemId
            ? BigInt(component.warehouseItemId)
            : null;
          const refs = { itemId, unitSnapshot: component.unit };
          if (itemId)
            await this.lines.validateReferences(tx, refs, warehouseId);
          const previous = matches.get(line.assembly!.components[index]);
          if (previous) previousRows.set(componentRow, previous.id);
          components.push({
            ...refs,
            rowNumber: componentRow++,
            quantity: component.quantity,
            externalItemId: component.itemId,
            manualItemMatch:
              previous?.manualItemMatch === true && !!previous.itemId,
            sourceArticle: component.itemArticle,
            sourceName: component.itemName,
            orderId: order?.id ?? null,
            externalOrderId: line.orderId,
            matchingStatus: itemId ? 'MATCHED' : 'UNMATCHED',
            error: component.error,
          });
        }
      rows.push({
        row: {
          ...data,
          externalItemId: line.itemId,
          manualItemMatch,
          sourceAssembly: sourceAssembly ?? Prisma.DbNull,
          orderId: order?.id ?? null,
          externalOrderId: line.orderId,
          rowNumber: line.rowNumber,
          quantity: line.quantity,
          sourceArticle: line.itemArticle,
          sourceName: line.itemName,
          matchingStatus: error ? 'UNMATCHED' : 'MATCHED',
          error,
        },
        components,
        previousRows,
      });
    }
    return rows;
  }
}
