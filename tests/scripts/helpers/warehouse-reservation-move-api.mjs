import { verifyMixedTransfers } from "./warehouse-transfers-mixed.mjs";
import { createReservationFixture } from "./warehouse-reservation-fixture.mjs";
import { startReservationHttp } from "./warehouse-reservation-http-context.mjs";
import { createMoveApiFixture } from "./warehouse-reservation-move-api-fixture.mjs";
import { verifyMoveApiBasic } from "./warehouse-reservation-move-api-basic.mjs";
import { verifyMoveApiAccess } from "./warehouse-reservation-move-api-access.mjs";
import { verifyMoveApiAtomicity } from "./warehouse-reservation-move-api-atomicity.mjs";
import {
  verifyMoveApiConcurrency,
  verifyMoveApiReplays,
} from "./warehouse-reservation-move-api-concurrency.mjs";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const {
  WarehouseTransfersService,
} = require("../../../backend/dist/src/warehouse/transfers/transfers.service.js");

export async function verifyReservationMoveApi(c, t) {
  const { manager, createOrder } = await createReservationFixture(c);
  const api = await startReservationHttp(c);
  const { request, admin, keeper } = api;
  const {
    WarehouseTransfersQueryService,
  } = require("../../../backend/dist/src/warehouse/transfers/transfers-query.service.js");
  const transfers = new WarehouseTransfersService(
    c.prisma,
    c.stock,
    c.audit,
    new WarehouseTransfersQueryService(c.prisma),
  );
  const fixture = createMoveApiFixture(c, manager, createOrder, request);
  try {
    await t.test(
      "move a whole location atomically, retaining order reservations and replaying safely",
      async () => {
        const {
          previewLocationTransfer,
          transferLocation,
        } = require("../../../backend/dist/src/warehouse/transfers/transfers-location.js");
        const first = await c.newItem(randomUUID());
        const second = await c.newItem(randomUUID());
        await c.receive(c.a, "5", first);
        await c.receive(c.a, "7", second);
        const order = await createOrder(randomUUID());
        await c.transaction((tx) =>
          manager.reserve(tx, {
            itemId: first,
            orderId: order.id,
            locationId: c.loc(c.a),
            quantity: "3",
          }),
        );
        const input = {
          requestKey: randomUUID(),
          fromLocationId: c.loc(c.a),
          toLocationId: c.loc(c.b),
          version: (
            await previewLocationTransfer(c.prisma, c.loc(c.a), admin.id)
          ).version,
        };
        const run = () =>
          transferLocation(c.prisma, transfers, input, admin.id);
        await c.prisma.warehouseItem.update({
          where: { id: BigInt(second) },
          data: { isActive: false },
        });
        await assert.rejects(run, /неактивны/);
        assert.equal(
          (await c.stock.getBalance(first, c.loc(c.a))).quantity,
          "5",
        );
        assert.equal(await c.stock.getBalance(first, c.loc(c.b)), null);
        await c.prisma.warehouseItem.update({
          where: { id: BigInt(second) },
          data: { isActive: true },
        });
        await c.receive(c.a, "1", second);
        await assert.rejects(
          run,
          (error) =>
            error.getResponse().code === "WAREHOUSE_LOCATION_CONTENTS_CHANGED",
        );
        assert.equal(await c.stock.getBalance(first, c.loc(c.b)), null);
        input.version = (
          await previewLocationTransfer(c.prisma, c.loc(c.a), admin.id)
        ).version;
        input.requestKey = randomUUID();
        const result = await run();
        assert.equal(result.ids.length, 2);
        assert.equal(
          (await c.stock.getBalance(first, c.loc(c.a))).quantity,
          "0",
        );
        assert.equal(
          (await c.stock.getBalance(second, c.loc(c.b))).quantity,
          "8",
        );
        await c.receive(c.a, "2", second);
        assert.deepEqual(await run(), result);
        assert.equal(
          (await c.stock.getBalance(second, c.loc(c.a))).quantity,
          "2",
        );
        const allocations =
          await c.prisma.warehouseReservationAllocation.findMany({
            where: {
              reservation: { itemId: BigInt(first), orderId: order.id },
            },
          });
        assert.deepEqual(
          allocations.map((a) => [String(a.locationId), a.quantity.toString()]),
          [[c.loc(c.b), "3"]],
        );
      },
    );
    const context = {
      request,
      admin,
      keeper,
      manager,
      transfers,
      createOrder,
      fixture,
    };
    await verifyMixedTransfers(c, t, context);
    await verifyMoveApiBasic(c, t, context);
    await verifyMoveApiAccess(c, t, context);
    await verifyMoveApiReplays(t, fixture);
    await verifyMoveApiAtomicity(c, t, fixture);
    await verifyMoveApiConcurrency(c, t, manager, transfers, admin, fixture);
  } finally {
    await api.close();
  }
}
