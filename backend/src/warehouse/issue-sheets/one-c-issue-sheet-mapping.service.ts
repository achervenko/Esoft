import { HttpException, Injectable } from '@nestjs/common';
import { Prisma, type WarehouseIssueSheetLine } from '@prisma/client';
import { WarehouseCatalogExternalLinksService } from '../catalog/catalog-external-links.service';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import { findWarehouseExternalLinks } from '../warehouse-external-links';
import { WarehouseIssueSheetLinesService } from './issue-sheets-lines.service';
import { sheetConflict } from './issue-sheets.model';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';
import { matchIssueSheetSourceLines } from './issue-sheets-source-matches';

const inactiveItemError = 'Номенклатура отключена. Выберите активную карточку.';
const unitMismatchError =
  'Единица измерения отличается. Выберите карточку с единицей из листа 1С.';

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
      unitSnapshot: string,
      previous?: WarehouseIssueSheetLine,
    ) => {
      const manualItemMatch =
        previous?.manualItemMatch === true && !!previous.itemId;
      const itemId = manualItemMatch
        ? previous.itemId
        : (
            await this.catalog.find(tx, {
              sourceSystem,
              externalId: externalItemId,
            })
          )?.itemId;
      if (!itemId)
        return {
          itemId: null,
          manualItemMatch: false,
          error: 'Номенклатура 1С не сопоставлена.',
        };
      const id = BigInt(itemId);
      if (
        manualItemMatch &&
        (previous.error === inactiveItemError ||
          previous.error === unitMismatchError)
      )
        return { itemId: id, manualItemMatch, error: previous.error };
      try {
        await this.lines.validateReferences(
          tx,
          { itemId: id, unitSnapshot },
          warehouseId,
        );
      } catch (error) {
        const code =
          error instanceof HttpException
            ? (error.getResponse() as { code?: string }).code
            : undefined;
        if (
          code !== 'WAREHOUSE_ISSUE_SHEET_ITEM_UNAVAILABLE' &&
          code !== 'WAREHOUSE_ISSUE_SHEET_UNIT_MISMATCH'
        )
          throw error;
        return {
          itemId: manualItemMatch ? id : null,
          manualItemMatch,
          error:
            code === 'WAREHOUSE_ISSUE_SHEET_UNIT_MISMATCH'
              ? unitMismatchError
              : inactiveItemError,
        };
      }
      return { itemId: id, manualItemMatch, error: null };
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
      const { itemId, manualItemMatch, error } = line.assembly
        ? { itemId: null, manualItemMatch: false, error: null }
        : await resolveItem(line.itemId, line.unit, previous);
      const order = line.orderId
        ? await tx.customerOrder.findUnique({
            where: { externalId: line.orderId },
            select: { id: true },
          })
        : null;
      const data = { itemId, unitSnapshot: line.unit };
      const componentMatches = await Promise.all(
        (line.assembly?.components ?? []).map((component) =>
          resolveItem(component.itemId, component.unit, matches.get(component)),
        ),
      );
      const sourceAssembly = line.assembly
        ? {
            ...line.assembly,
            components: line.assembly.components.map((component, index) => {
              const match = componentMatches[index];
              return {
                ...component,
                warehouseItemId: match.itemId?.toString() ?? null,
                error: match.error,
              };
            }),
          }
        : null;
      const components: ImportRow[] = [];
      if (sourceAssembly)
        for (const [index, component] of sourceAssembly.components.entries()) {
          while (occupied.has(componentRow)) componentRow++;
          const { itemId, manualItemMatch } = componentMatches[index];
          const refs = { itemId, unitSnapshot: component.unit };
          const previous = matches.get(line.assembly!.components[index]);
          if (previous) previousRows.set(componentRow, previous.id);
          components.push({
            ...refs,
            rowNumber: componentRow++,
            quantity: component.quantity,
            externalItemId: component.itemId,
            manualItemMatch,
            sourceArticle: component.itemArticle,
            sourceName: component.itemName,
            orderId: order?.id ?? null,
            externalOrderId: line.orderId,
            matchingStatus: component.error ? 'UNMATCHED' : 'MATCHED',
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
