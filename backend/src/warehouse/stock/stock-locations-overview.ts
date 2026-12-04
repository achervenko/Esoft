import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  warehouseItemSummaryDto,
  warehouseItemSummarySelect,
} from '../catalog/catalog.dto';
import {
  locationWithWarehouseDto,
  locationWithWarehouseSelect,
} from '../storage-structure/storage-structure.dto';
import { parseStockOverview } from './stock-overview.validation';
import { stockId } from './stock.validation';
import { stockQuantityDto } from './stock-quantities';
import { stockLocationNameMatches } from './stock-location-search';

const inStock = { quantity: { gt: 0 } };

export function listStockLocations(prisma: PrismaService, query: unknown) {
  const { warehouseId, search, limit, offset, page } =
    parseStockOverview(query);
  const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const filters = Prisma.sql`WHERE TRUE
    ${warehouseId === undefined ? Prisma.empty : Prisma.sql`AND l.warehouse_id = ${warehouseId}`}
    ${
      search
        ? Prisma.sql`AND (${stockLocationNameMatches(Prisma.sql`l.name`, pattern)} OR EXISTS (
      SELECT 1
      FROM warehouse_balances b
      JOIN warehouse_items i ON i.id = b.item_id
      WHERE b.storage_location_id = l.id AND b.quantity > 0
        AND (i.name ILIKE ${pattern} OR i.article ILIKE ${pattern})
    ))`
        : Prisma.empty
    }`;
  return prisma.$transaction(
    async (tx) => {
      const sorted = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT l.id
        FROM warehouse_storage_locations l
        JOIN warehouses w ON w.id = l.warehouse_id
        ${filters}
        ORDER BY w.name, l.purpose DESC, EXISTS (
          SELECT 1 FROM warehouse_balances b
          WHERE b.storage_location_id = l.id AND b.quantity > 0
        ) DESC, l.name, l.id
        LIMIT ${limit} OFFSET ${offset}
      `;
      const locations = await tx.warehouseStorageLocation.findMany({
        where: { id: { in: sorted.map(({ id }) => id) } },
        select: {
          ...locationWithWarehouseSelect,
          _count: { select: { balances: { where: inStock } } },
        },
      });
      const byId = new Map(
        locations.map((location) => [location.id, location]),
      );
      const [{ total }] = await tx.$queryRaw<{ total: bigint }[]>`
        SELECT COUNT(*) AS total FROM warehouse_storage_locations l ${filters}
      `;
      return {
        items: sorted.map(({ id }) => {
          const location = byId.get(id)!;
          return {
            ...locationWithWarehouseDto(location),
            itemsCount: location._count.balances,
          };
        }),
        total: Number(total),
        page,
        limit,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export function readStockLocation(
  prisma: PrismaService,
  id: string,
  query: unknown,
) {
  const storageLocationId = stockId(id, 'locationId');
  const { page, limit, offset } = parseStockOverview(query);
  return prisma.$transaction(
    async (tx) => {
      const location = await tx.warehouseStorageLocation.findUnique({
        where: { id: storageLocationId },
        select: locationWithWarehouseSelect,
      });
      if (!location) throw new NotFoundException('Место хранения не найдено.');
      const where = { storageLocationId, ...inStock };
      const balances = await tx.warehouseBalance.findMany({
        where,
        select: {
          id: true,
          itemId: true,
          storageLocationId: true,
          quantity: true,
          item: { select: warehouseItemSummarySelect },
        },
        orderBy: [{ item: { article: 'asc' } }, { id: 'asc' }],
        skip: offset,
        take: limit,
      });
      const total = await tx.warehouseBalance.count({ where });
      const allocations = balances.length
        ? await tx.warehouseReservationAllocation.findMany({
            where: {
              locationId: storageLocationId,
              quantity: { gt: 0 },
              reservation: {
                itemId: { in: balances.map(({ itemId }) => itemId) },
              },
            },
            select: {
              quantity: true,
              reservation: {
                select: {
                  id: true,
                  itemId: true,
                  order: { select: { id: true, number: true, name: true } },
                },
              },
            },
            orderBy: { reservationId: 'asc' },
          })
        : [];
      const byItem = new Map<bigint, typeof allocations>();
      for (const allocation of allocations) {
        const key = allocation.reservation.itemId;
        const group = byItem.get(key);
        if (group) group.push(allocation);
        else byItem.set(key, [allocation]);
      }
      return {
        items: balances.map((balance) => {
          const itemAllocations = byItem.get(balance.itemId) ?? [];
          const reserved = itemAllocations.reduce(
            (sum, allocation) => sum.plus(allocation.quantity),
            new Prisma.Decimal(0),
          );
          const quantities = stockQuantityDto(
            balance.quantity,
            reserved,
            location.purpose,
          );
          return {
            id: String(balance.id),
            item: warehouseItemSummaryDto(balance.item),
            quantity: balance.quantity.toString(),
            reservations: itemAllocations.map((allocation) => ({
              reservationId: allocation.reservation.id,
              order: allocation.reservation.order,
              quantity: allocation.quantity.toString(),
            })),
            ...quantities,
          };
        }),
        total,
        page,
        limit,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
