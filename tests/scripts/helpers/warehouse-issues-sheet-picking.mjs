import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { code } from "./warehouse-issues-test-context.mjs";
import { createReservationFixture } from "./warehouse-reservation-fixture.mjs";
import { verifyCredit } from "./warehouse-issues-sheet-credit.mjs";

export async function verifyPicking(c) {
  const fixture = await c.fixture(["10"]);
  const source = fixture.balances[0];
  const assembly =
    (await c.prisma.warehouseStorageLocation.findFirst({
      where: { warehouseId: c.warehouse.id, purpose: "ASSEMBLY" },
    })) ??
    (await c.prisma.warehouseStorageLocation.create({
      data: {
        name: "Сборка",
        warehouseId: c.warehouse.id,
        purpose: "ASSEMBLY",
      },
    }));
  const { first, second } = await createReservationFixture({
    ...c,
    actor: c.admin,
  });
  const reserve = (orderId, quantity) =>
    c.prisma.warehouseReservation.create({
      data: {
        id: randomUUID(),
        orderId,
        itemId: fixture.item.id,
        quantity,
        allocations: {
          create: {
            id: randomUUID(),
            locationId: source.storageLocationId,
            quantity,
          },
        },
      },
    });
  const own = await reserve(first.id, "3");
  const other = await reserve(second.id, "4");
  const sheet = await c.sheets.create(
    { name: "Отбор", warehouseId: String(c.warehouse.id) },
    c.keeper.id,
  );
  const line = await c.sheets.addLine(
    sheet.id,
    {
      itemId: String(fixture.item.id),
      quantity: "8",
      rowNumber: 1,
      matchingStatus: "MATCHED",
    },
    c.keeper.id,
  );
  await c.prisma.warehouseIssueSheetLine.update({
    where: { id: BigInt(line.id) },
    data: { orderId: first.id },
  });
  await c.sheets.markReady(sheet.id, c.keeper.id);
  const request = {
    requestKey: randomUUID(),
    itemId: String(fixture.item.id),
    fromLocationId: String(source.storageLocationId),
    quantity: "5",
  };
  const pick = (input) => c.picking.pick(sheet.id, line.id, input, c.keeper.id);
  await assert.rejects(
    pick({ ...request, quantity: "7" }),
    code("WAREHOUSE_ISSUE_SHEET_PICK_INSUFFICIENT"),
  );
  const result = await pick(request);
  assert.deepEqual(await pick(request), result);
  await assert.rejects(
    pick({ ...request, quantity: "4" }),
    code("WAREHOUSE_ISSUE_SHEET_PICK_REQUEST_CONFLICT"),
  );
  assert.equal(result.reservedQuantity, "3");
  assert.equal(result.freeQuantity, "2");
  assert.equal(await c.balanceQuantity(source.id), "5");
  const staged = await c.prisma.warehouseBalance.findUniqueOrThrow({
    where: {
      itemId_storageLocationId: {
        itemId: fixture.item.id,
        storageLocationId: assembly.id,
      },
    },
  });
  assert.equal(staged.quantity.toString(), "5");
  assert.equal(
    await c.prisma.warehouseReservationAllocation.count({
      where: { reservationId: own.id, locationId: assembly.id },
    }),
    1,
  );
  assert.equal(
    await c.prisma.warehouseReservationAllocation.count({
      where: { reservationId: other.id, locationId: source.storageLocationId },
    }),
    1,
  );
  const [progress] = (await c.sheetQueries.lines(sheet.id, {})).items;
  assert.equal(progress.pickedQuantity, "5");
  assert.equal(progress.remainingToPick, "3");
  assert.equal(progress.issuedQuantity, "0");
  assert.deepEqual(
    progress.allocations.map(({ id }) => id),
    result.allocationIds,
  );
  await assert.rejects(
    c
      .createBrokenPicking()
      .pick(
        sheet.id,
        line.id,
        { ...request, requestKey: randomUUID(), quantity: "1" },
        c.keeper.id,
      ),
    /Pick audit unavailable/,
  );
  assert.equal(await c.balanceQuantity(source.id), "5");
  const { version } = await c.sheetQueries.totals(sheet.id, c.keeper.id);
  await assert.rejects(
    c.brokenFinalize.finalize(sheet.id, c.keeper.id, version),
    /Finalize audit unavailable/,
  );
  await assert.rejects(
    c.prisma.$transaction((tx) =>
      c.stock.issueStock(
        { tx, actorUserId: c.keeper.id },
        String(fixture.item.id),
        String(assembly.id),
        "1",
      ),
    ),
    /Assembly stock requires an issue sheet operation/,
  );
  const attempts = await Promise.allSettled(
    [c.admin, c.keeper].map(({ id }) =>
      c.picking.pick(
        sheet.id,
        line.id,
        { ...request, requestKey: randomUUID(), quantity: "1" },
        id,
      ),
    ),
  );
  assert.equal(
    attempts.filter(({ status }) => status === "fulfilled").length,
    1,
  );
  assert.equal(await c.balanceQuantity(source.id), "4");
  const input = {
    toLocationId: String(source.storageLocationId),
    requestKey: randomUUID(),
    allocations: result.allocationIds.map((allocationId) => ({
      allocationId,
      quantity: "1",
    })),
  };
  const returnGoods = (body, actor = c.keeper.id) =>
    c.returns.returnToShelf(sheet.id, line.id, body, actor);
  const unavailable = await c.prisma.warehouseStorageLocation.create({
    data: {
      name: "Недоступная полка",
      warehouseId: c.warehouse.id,
      isActive: false,
    },
  });
  await assert.rejects(
    returnGoods({ ...input, toLocationId: String(unavailable.id) }),
    code("WAREHOUSE_ISSUE_SHEET_RETURN_LOCATION_INVALID"),
  );
  await assert.rejects(
    returnGoods({
      ...input,
      allocations: [{ ...input.allocations[0], quantity: "4" }],
    }),
    code("WAREHOUSE_ISSUE_SHEET_RETURN_INSUFFICIENT"),
  );
  await assert.rejects(
    returnGoods({ ...input, toLocationId: String(assembly.id) }),
    code("WAREHOUSE_ISSUE_SHEET_RETURN_LOCATION_INVALID"),
  );
  await assert.rejects(
    c.brokenReturns.returnToShelf(sheet.id, line.id, input, c.keeper.id),
    /Return audit unavailable/,
  );
  assert.equal(await c.balanceQuantity(source.id), "4");
  const returned = await returnGoods(input);
  assert.equal(returned.reservedQuantity, "1");
  assert.equal(returned.freeQuantity, "1");
  assert.equal(returned.pickedQuantity, "4");
  assert.equal(await c.balanceQuantity(source.id), "6");
  assert.deepEqual(
    await returnGoods({
      ...input,
      allocations: [...input.allocations].reverse(),
    }),
    returned,
  );
  await assert.rejects(
    returnGoods({
      ...input,
      allocations: [{ ...input.allocations[0], quantity: "2" }],
    }),
    code("WAREHOUSE_ISSUE_SHEET_RETURN_REQUEST_CONFLICT"),
  );
  const remaining = await c.prisma.warehouseIssueSheetAllocation.findMany({
    where: { lineId: BigInt(line.id) },
  });
  const all = remaining.map(({ id, quantity }) => ({
    allocationId: String(id),
    quantity: quantity.toString(),
  }));
  const attemptsToReturn = await Promise.allSettled(
    [c.admin, c.keeper].map(({ id }) =>
      returnGoods({ ...input, requestKey: randomUUID(), allocations: all }, id),
    ),
  );
  assert.equal(
    attemptsToReturn.filter(({ status }) => status === "fulfilled").length,
    1,
  );
  assert.equal(await c.balanceQuantity(source.id), "10");
  assert.equal(
    await c.prisma.warehouseIssueSheetAllocation.count({
      where: { lineId: BigInt(line.id) },
    }),
    0,
  );
  assert.equal((await c.sheetQueries.findOne(sheet.id)).status, "IN_PROGRESS");
  await verifyCredit(c, {
    sheet,
    line,
    source,
    assembly,
    item: fixture.item,
    first,
    second,
  });
}
