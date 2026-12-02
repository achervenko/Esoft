import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { WarehouseCatalogExternalLinksService } from '../catalog/catalog-external-links.service';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import { findWarehouseExternalLinks } from '../warehouse-external-links';
import { WarehouseIssueSheetLinesService } from './issue-sheets-lines.service';
import { sheetConflict } from './issue-sheets.model';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';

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
    if (activeWarehouses.size !== 1 || warehouseId === undefined)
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
  ) {
    const rows: { row: ImportRow; components: ImportRow[] }[] = [];
    const occupied = new Set([
      ...existingRowNumbers,
      ...lines.map(({ rowNumber }) => rowNumber),
    ]);
    let componentRow = 1;
    for (const line of lines) {
      const link = line.assembly
        ? null
        : await this.catalog.find(tx, {
            sourceSystem,
            externalId: line.itemId,
          });
      const order = line.orderId
        ? await tx.customerOrder.findUnique({
            where: { externalId: line.orderId },
            select: { id: true },
          })
        : null;
      const itemId = link ? BigInt(link.itemId) : null;
      const error =
        itemId || line.assembly ? null : 'Номенклатура 1С не сопоставлена.';
      const data = { itemId, unitSnapshot: line.unit };
      if (itemId) await this.lines.validateReferences(tx, data, warehouseId);
      const sourceAssembly = line.assembly
        ? {
            ...line.assembly,
            components: await Promise.all(
              line.assembly.components.map(async (component) => {
                const link = await this.catalog.find(tx, {
                  sourceSystem,
                  externalId: component.itemId,
                });
                return {
                  ...component,
                  warehouseItemId: link?.itemId ?? null,
                  error: link ? null : 'Номенклатура 1С не сопоставлена.',
                };
              }),
            ),
          }
        : null;
      const components: ImportRow[] = [];
      if (sourceAssembly)
        for (const component of sourceAssembly.components) {
          while (occupied.has(componentRow)) componentRow++;
          const itemId = component.warehouseItemId
            ? BigInt(component.warehouseItemId)
            : null;
          const refs = { itemId, unitSnapshot: component.unit };
          if (itemId)
            await this.lines.validateReferences(tx, refs, warehouseId);
          components.push({
            ...refs,
            rowNumber: componentRow++,
            quantity: component.quantity,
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
      });
    }
    return rows;
  }
}
