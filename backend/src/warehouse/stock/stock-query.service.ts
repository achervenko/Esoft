import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { stockError } from './stock.errors';
import { assertStockTransaction } from './stock-locks';
import { balanceDto, balanceSelect, type BalanceFilters } from './stock.types';
import { parseBalanceFilters, stockId } from './stock.validation';
import {
  readReservedQuantities,
  stockPairKey,
  stockQuantityDto,
  readStockGroupQuantities,
  stockGroupKey,
} from './stock-quantities';

@Injectable()
export class WarehouseStockQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async getBalances(filters?: BalanceFilters, tx?: Prisma.TransactionClient) {
    if (tx) assertStockTransaction(tx);
    const query = parseBalanceFilters(filters);
    const quantity: Prisma.DecimalFilter = {
      ...(query.quantityState === 'POSITIVE' ? { gt: 0 } : {}),
      ...(query.quantityState === 'ZERO' ? { equals: 0 } : {}),
      ...(query.min !== undefined ? { gte: query.min } : {}),
      ...(query.max !== undefined ? { lte: query.max } : {}),
    };
    const where: Prisma.WarehouseBalanceWhereInput = {
      itemId: query.itemIds ? { in: query.itemIds } : undefined,
      storageLocationId: query.locationIds
        ? { in: query.locationIds }
        : undefined,
      item:
        query.itemActive === undefined
          ? undefined
          : { isActive: query.itemActive },
      storageLocation: {
        warehouseId: query.warehouseId,
        isActive: query.locationActive,
      },
      quantity,
    };
    const order: Prisma.WarehouseBalanceOrderByWithRelationInput =
      query.sortBy === 'quantity'
        ? { quantity: query.sortOrder }
        : query.sortBy === 'location'
          ? { storageLocation: { name: query.sortOrder } }
          : { item: { article: query.sortOrder } };
    const read = async (client: Prisma.TransactionClient) => {
      const items = await client.warehouseBalance.findMany({
        where,
        select: balanceSelect,
        orderBy: [order, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });
      const total = await client.warehouseBalance.count({ where });
      const reserved = await readReservedQuantities(client, items);
      return {
        items: items.map((row) => ({
          ...balanceDto(row),
          ...stockQuantityDto(
            row.quantity,
            reserved.get(stockPairKey(row)),
            row.storageLocation.purpose,
          ),
        })),
        total,
        page: query.page,
        limit: query.limit,
      };
    };
    return tx
      ? read(tx)
      : this.prisma.$transaction(read, {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        });
  }

  async getBalance(
    itemId: string,
    locationId: string,
    tx?: Prisma.TransactionClient,
  ) {
    if (tx) assertStockTransaction(tx);
    const read = async (client: Prisma.TransactionClient) => {
      const row = await client.warehouseBalance.findUnique({
        where: {
          itemId_storageLocationId: {
            itemId: stockId(itemId, 'itemId'),
            storageLocationId: stockId(locationId, 'locationId'),
          },
        },
        select: balanceSelect,
      });
      if (!row) return null;
      const reserved = await readReservedQuantities(client, [row]);
      return {
        ...balanceDto(row),
        ...stockQuantityDto(
          row.quantity,
          reserved.get(stockPairKey(row)),
          row.storageLocation.purpose,
        ),
      };
    };
    return tx
      ? read(tx)
      : this.prisma.$transaction(read, {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        });
  }

  async getItemTotal(
    itemId: string,
    warehouseValue?: string,
    tx?: Prisma.TransactionClient,
  ) {
    return (await this.getItemSummary(itemId, warehouseValue, tx)).quantity;
  }

  async getItemSummary(
    itemId: string,
    warehouseValue?: string,
    tx?: Prisma.TransactionClient,
  ) {
    if (tx) assertStockTransaction(tx);
    const id = stockId(itemId, 'itemId');
    const warehouseId =
      warehouseValue === undefined
        ? undefined
        : stockId(warehouseValue, 'warehouseId');
    const read = async (client: Prisma.TransactionClient) => {
      if (
        !(await client.warehouseItem.findUnique({
          where: { id },
          select: { id: true },
        }))
      )
        stockError(
          404,
          'WAREHOUSE_ITEM_NOT_FOUND',
          'Номенклатура не найдена.',
          { itemId },
        );
      const group = { itemId: id, warehouseId: warehouseId ?? null };
      const result = await readStockGroupQuantities(client, [group]);
      return result.get(stockGroupKey(group))!;
    };
    return tx
      ? read(tx)
      : this.prisma.$transaction(read, {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        });
  }
}
