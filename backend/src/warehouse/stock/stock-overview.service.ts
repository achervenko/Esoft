import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { parseStockOverview } from './stock-overview.validation';
import { stockId } from './stock.validation';
import { stockLocationNameMatches } from './stock-location-search';
import {
  listStockLocations,
  readStockLocation,
} from './stock-locations-overview';
import {
  readReservedQuantities,
  readStockGroupQuantities,
  stockGroupKey,
  stockPairKey,
  stockQuantityDto,
} from './stock-quantities';
import { warehouseItemSummaryDto } from '../catalog/catalog.dto';
import {
  warehouseDto,
  locationWithWarehouseDto,
  locationWithWarehouseSelect,
} from '../storage-structure/storage-structure.dto';
type Group = {
  item_id: bigint;
  warehouse_id: bigint;
  quantity: Prisma.Decimal;
  locations_count: bigint;
};
@Injectable()
export class WarehouseStockOverviewService {
  constructor(private readonly prisma: PrismaService) {}
  listStockLocations(query: unknown) {
    return listStockLocations(this.prisma, query);
  }
  readStockLocation(id: string, query: unknown) {
    return readStockLocation(this.prisma, id, query);
  }
  list(value: unknown) {
    const q = parseStockOverview(value);
    const conditions = [Prisma.sql`TRUE`];
    if (q.warehouseId)
      conditions.push(Prisma.sql`l.warehouse_id = ${q.warehouseId}`);
    if (q.search) {
      const pattern =
        '%' + q.search.replace(/[\\%_]/g, (char) => '\\' + char) + '%';
      conditions.push(
        Prisma.sql`(i.article ILIKE ${pattern} OR i.name ILIKE ${pattern} OR (b.item_id, l.warehouse_id) IN (
          SELECT matched.item_id, ml.warehouse_id
          FROM warehouse_balances matched
          JOIN warehouse_storage_locations ml ON ml.id = matched.storage_location_id
          WHERE ${stockLocationNameMatches(Prisma.sql`ml.name`, pattern)}
          ${q.quantityState === 'POSITIVE' ? Prisma.sql`AND matched.quantity > 0` : Prisma.empty}
        ))`,
      );
    }
    // The location filter selects item/warehouse groups; totals cover the entire warehouse.
    if (q.locationId)
      conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM warehouse_balances matched JOIN warehouse_storage_locations ml ON ml.id=matched.storage_location_id
      WHERE matched.item_id=b.item_id AND ml.warehouse_id=l.warehouse_id AND ml.id=${q.locationId}
      ${q.quantityState === 'POSITIVE' ? Prisma.sql`AND matched.quantity > 0` : Prisma.empty})`);
    const having =
      q.quantityState === 'POSITIVE'
        ? Prisma.sql`HAVING SUM(b.quantity)>0`
        : q.quantityState === 'ZERO'
          ? Prisma.sql`HAVING SUM(b.quantity)=0`
          : Prisma.empty;
    const grouped = Prisma.sql`SELECT b.item_id,l.warehouse_id,SUM(b.quantity) AS quantity,
      COUNT(*) FILTER (WHERE b.quantity>0) AS locations_count
      FROM warehouse_balances b JOIN warehouse_storage_locations l ON l.id=b.storage_location_id
      ${q.search ? Prisma.sql`JOIN warehouse_items i ON i.id=b.item_id` : Prisma.empty}
      WHERE ${Prisma.join(conditions, ' AND ')}
      GROUP BY b.item_id,l.warehouse_id ${having}`;
    const order = {
      article: Prisma.sql`i.article`,
      name: Prisma.sql`i.name`,
      quantity: Prisma.sql`g.quantity`,
      warehouse: Prisma.sql`w.name`,
    }[q.sortBy];
    const direction =
      q.sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    return this.prisma.$transaction(
      async (tx) => {
        // Materialize once; the count row survives even when the requested page is empty.
        const rows = await tx.$queryRaw<
          ({ [K in keyof Group]: Group[K] | null } & { total: bigint })[]
        >`WITH grouped AS MATERIALIZED (${grouped}),
        page AS (
          SELECT g.*,${order} AS sort_key FROM grouped g
          JOIN warehouse_items i ON i.id=g.item_id JOIN warehouses w ON w.id=g.warehouse_id
          ORDER BY ${order} ${direction},g.item_id ASC,g.warehouse_id ASC LIMIT ${q.limit} OFFSET ${q.offset}
        )
        SELECT page.*,counts.total FROM (SELECT COUNT(*) AS total FROM grouped) counts
        LEFT JOIN page ON TRUE
        ORDER BY page.sort_key ${direction},page.item_id ASC,page.warehouse_id ASC`;
        const groups = rows.filter(
          (row): row is Group & { total: bigint } => row.item_id !== null,
        );
        const [catalog, warehouses] = await Promise.all([
          tx.warehouseItem.findMany({
            where: { id: { in: groups.map((g) => g.item_id) } },
          }),
          tx.warehouse.findMany({
            where: { id: { in: groups.map((g) => g.warehouse_id) } },
          }),
        ]);
        const itemMap = new Map(catalog.map((item) => [String(item.id), item]));
        const warehouseMap = new Map(warehouses.map((w) => [String(w.id), w]));
        const previewIds = groups.length
          ? await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
          WITH selected(item_id,warehouse_id,positive) AS (VALUES ${Prisma.join(groups.map((g) => Prisma.sql`(${g.item_id}::bigint,${g.warehouse_id}::bigint,${g.locations_count > 0n}::boolean)`))})
          SELECT preview.id FROM selected s CROSS JOIN LATERAL (
            SELECT b.id FROM warehouse_balances b JOIN warehouse_storage_locations l ON l.id=b.storage_location_id
            WHERE b.item_id=s.item_id AND l.warehouse_id=s.warehouse_id AND (NOT s.positive OR b.quantity>0)
            ORDER BY l.name,b.id LIMIT 3
          ) preview`)
          : [];
        const previews = await tx.warehouseBalance.findMany({
          where: { id: { in: previewIds.map((b) => b.id) } },
          orderBy: [{ storageLocation: { name: 'asc' } }, { id: 'asc' }],
          include: { storageLocation: { select: locationWithWarehouseSelect } },
        });
        const reserved = await readReservedQuantities(tx, previews);
        const totals = await readStockGroupQuantities(
          tx,
          groups.map((g) => ({
            itemId: g.item_id,
            warehouseId: g.warehouse_id,
          })),
        );
        const items = groups.map((g) => {
          const item = itemMap.get(String(g.item_id))!;
          const warehouse = warehouseMap.get(String(g.warehouse_id))!;
          return {
            id: `${g.item_id}:${g.warehouse_id}`,
            item: { ...warehouseItemSummaryDto(item), photo: null },
            warehouse: warehouseDto(warehouse),
            ...totals.get(
              stockGroupKey({ itemId: g.item_id, warehouseId: g.warehouse_id }),
            )!,
            locationsCount: Number(g.locations_count),
            locationsPreview: previews
              .filter(
                (b) =>
                  b.itemId === g.item_id &&
                  b.storageLocation.warehouseId === g.warehouse_id,
              )
              .map((b) => ({
                location: locationWithWarehouseDto(b.storageLocation),
                quantity: b.quantity.toString(),
                ...stockQuantityDto(
                  b.quantity,
                  reserved.get(stockPairKey(b)),
                  b.storageLocation.purpose,
                ),
              })),
          };
        });
        return {
          items,
          total: Number(rows[0].total),
          page: q.page,
          limit: q.limit,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  distribution(itemValue: string, warehouseValue: string) {
    const itemId = stockId(itemValue, 'itemId'),
      warehouseId = stockId(warehouseValue, 'warehouseId');
    return this.prisma.$transaction(
      async (tx) => {
        const [item, warehouse, balances] = await Promise.all([
          tx.warehouseItem.findUnique({ where: { id: itemId } }),
          tx.warehouse.findUnique({ where: { id: warehouseId } }),
          tx.warehouseBalance.findMany({
            where: { itemId, storageLocation: { warehouseId } },
            orderBy: [{ storageLocation: { name: 'asc' } }, { id: 'asc' }],
            include: {
              storageLocation: { select: locationWithWarehouseSelect },
            },
          }),
        ]);
        if (!item || !warehouse)
          throw new NotFoundException({
            code: 'WAREHOUSE_STOCK_NOT_FOUND',
            message: 'Товар или склад не найден.',
          });
        const total = balances.reduce(
          (sum, b) => sum.plus(b.quantity),
          new Prisma.Decimal(0),
        );
        const reserved = await readReservedQuantities(tx, balances);
        const allocations = await tx.warehouseReservationAllocation.findMany({
          where: {
            locationId: { in: balances.map((b) => b.storageLocationId) },
            quantity: { gt: 0 },
            reservation: { itemId },
          },
          include: {
            reservation: {
              select: {
                id: true,
                order: { select: { id: true, number: true, name: true } },
              },
            },
          },
          orderBy: [{ reservationId: 'asc' }],
        });
        const quantities = balances.map((b) => {
          const reservedQuantity = reserved.get(stockPairKey(b));
          return {
            reservations: allocations
              .filter((a) => a.locationId === b.storageLocationId)
              .map((a) => ({
                reservationId: a.reservation.id,
                order: a.reservation.order,
                quantity: a.quantity.toString(),
              })),
            balanceId: String(b.id),
            location: locationWithWarehouseDto(b.storageLocation),
            quantity: b.quantity.toString(),
            ...stockQuantityDto(
              b.quantity,
              reservedQuantity,
              b.storageLocation.purpose,
            ),
          };
        });
        const reservedTotal = quantities.reduce(
          (sum, b) => sum.plus(b.reservedQuantity),
          new Prisma.Decimal(0),
        );
        const freeTotal = quantities.reduce(
          (sum, b) => sum.plus(b.freeQuantity),
          new Prisma.Decimal(0),
        );
        return {
          item: { ...warehouseItemSummaryDto(item), photo: null },
          warehouse: warehouseDto(warehouse),
          totalQuantity: total.toString(),
          reservedQuantity: reservedTotal.toString(),
          freeQuantity: freeTotal.toString(),
          reservationMismatch: quantities.some((b) => b.reservationMismatch),
          locations: quantities,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
