import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { code } from "./warehouse-issues-test-context.mjs";

export async function verifyCredit(
  c,
  { sheet, line, source, assembly, item, first, second },
) {
  const targetLine = async (orderId, quantity = "3") => {
    const target = await c.sheets.create(
      { name: "Зачёт", warehouseId: String(c.warehouse.id) },
      c.keeper.id,
    );
    const row = await c.sheets.addLine(
      target.id,
      {
        rowNumber: 1,
        itemId: String(item.id),
        quantity,
        matchingStatus: "MATCHED",
      },
      c.keeper.id,
    );
    await c.prisma.warehouseIssueSheetLine.update({
      where: { id: BigInt(row.id) },
      data: { orderId },
    });
    await c.sheets.markReady(target.id, c.keeper.id);
    return { targetSheetId: target.id, targetLineId: row.id };
  };
  const picked = await c.picking.pick(
    sheet.id,
    line.id,
    {
      itemId: String(item.id),
      fromLocationId: String(source.storageLocationId),
      quantity: "5",
      requestKey: randomUUID(),
    },
    c.keeper.id,
  );
  const target = await targetLine(first.id);
  const wrongOrder = await targetLine(second.id);
  const [reservedId, freeId] = picked.allocationIds;
  const input = {
    ...target,
    requestKey: randomUUID(),
    allocations: [
      { allocationId: reservedId, quantity: "2" },
      { allocationId: freeId, quantity: "1" },
    ],
  };
  const transfer = (body, actor = c.keeper.id) =>
    c.credits.credit(sheet.id, line.id, body, actor);
  const snapshot = async () => ({
    balances: await c.prisma.warehouseBalance.findMany({
      where: { itemId: item.id },
      orderBy: { id: "asc" },
    }),
    reserves: await c.prisma.warehouseReservationAllocation.findMany({
      where: { reservation: { itemId: item.id } },
      orderBy: { id: "asc" },
    }),
  });
  const before = await snapshot();
  await assert.rejects(
    transfer({ ...input, ...wrongOrder }),
    code("WAREHOUSE_ISSUE_SHEET_CREDIT_ORDER"),
  );
  await assert.rejects(
    transfer({
      ...input,
      allocations: [
        { allocationId: reservedId, quantity: "3" },
        ...input.allocations.slice(1),
      ],
    }),
    code("WAREHOUSE_ISSUE_SHEET_CREDIT_OVERPICKED"),
  );
  await assert.rejects(
    c.brokenCredits.credit(sheet.id, line.id, input, c.keeper.id),
    /Credit audit unavailable/,
  );
  assert.equal(
    (await c.sheetQueries.findOne(target.targetSheetId)).status,
    "READY",
  );
  const result = await transfer(input);
  assert.equal(result.source.pickedQuantity, "2");
  assert.equal(result.target.pickedQuantity, "3");
  assert.equal(result.target.status, "IN_PROGRESS");
  assert.equal(result.reservedQuantity, "2");
  assert.equal(result.freeQuantity, "1");
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(
    await transfer({ ...input, allocations: [...input.allocations].reverse() }),
    result,
  );
  await assert.rejects(
    transfer({ ...input, allocations: input.allocations.slice(1) }),
    code("WAREHOUSE_ISSUE_SHEET_CREDIT_REQUEST_CONFLICT"),
  );

  const last = await targetLine(first.id);
  const remainder = {
    ...last,
    allocations: [
      { allocationId: reservedId, quantity: "1" },
      { allocationId: freeId, quantity: "1" },
    ],
  };
  const attempts = await Promise.allSettled(
    [c.admin, c.keeper].map(({ id }) =>
      transfer({ ...remainder, requestKey: randomUUID() }, id),
    ),
  );
  assert.equal(
    attempts.filter(({ status }) => status === "fulfilled").length,
    1,
  );
  assert.equal(
    await c.prisma.warehouseIssueSheetAllocation.count({
      where: { lineId: BigInt(line.id) },
    }),
    0,
  );
  assert.deepEqual(await snapshot(), before);
  await c.returns.returnToShelf(
    target.targetSheetId,
    target.targetLineId,
    {
      toLocationId: String(source.storageLocationId),
      requestKey: randomUUID(),
      allocations: result.allocations.map(
        ({ targetAllocationId, quantity }) => ({
          allocationId: targetAllocationId,
          quantity,
        }),
      ),
    },
    c.keeper.id,
  );
  const onAssembly = await c.prisma.warehouseBalance.findUniqueOrThrow({
    where: {
      itemId_storageLocationId: {
        itemId: item.id,
        storageLocationId: assembly.id,
      },
    },
  });
  assert.equal(onAssembly.quantity.toString(), "2");
  const repicked = await c.picking.pick(
    sheet.id,
    line.id,
    {
      itemId: String(item.id),
      fromLocationId: String(source.storageLocationId),
      quantity: "1",
      requestKey: randomUUID(),
    },
    c.keeper.id,
  );
  const [lastLine] = (await c.sheetQueries.lines(last.targetSheetId, {})).items;
  const opposite = await Promise.all([
    transfer({
      ...last,
      requestKey: randomUUID(),
      allocations: [{ allocationId: repicked.allocationIds[0], quantity: "1" }],
    }),
    c.credits.credit(
      last.targetSheetId,
      last.targetLineId,
      {
        targetSheetId: sheet.id,
        targetLineId: line.id,
        requestKey: randomUUID(),
        allocations: [
          { allocationId: lastLine.allocations[0].id, quantity: "1" },
        ],
      },
      c.admin.id,
    ),
  ]);
  assert.equal(opposite.length, 2);
  const otherLineId = opposite[0].allocations[0].targetAllocationId;
  const credited =
    await c.prisma.warehouseIssueSheetAllocation.findUniqueOrThrow({
      where: { id: BigInt(otherLineId) },
    });
  const unitsBefore = await c.balanceQuantity(onAssembly.id);
  const primaryBefore = (await c.sheetQueries.lines(sheet.id, {})).items[0];
  const targetBefore = (await c.sheetQueries.lines(last.targetSheetId, {}))
    .items[0];
  const primaryTotals = await c.sheetQueries.totals(sheet.id, c.keeper.id);
  await c.sheets.finalize(sheet.id, c.keeper.id, primaryTotals.version);
  assert.equal(
    await c.balanceQuantity(onAssembly.id),
    String(Number(unitsBefore) - Number(primaryBefore.pickedQuantity)),
  );
  assert.equal(
    await c.prisma.warehouseIssueSheetAllocation.count({
      where: { id: credited.id },
    }),
    1,
  );
  const targetTotals = await c.sheetQueries.totals(
    last.targetSheetId,
    c.keeper.id,
  );
  await c.sheets.finalize(
    last.targetSheetId,
    c.keeper.id,
    targetTotals.version,
  );
  assert.equal(
    (await c.sheetQueries.lines(last.targetSheetId, {})).items[0]
      .issuedQuantity,
    targetBefore.pickedQuantity,
  );
  assert.equal(
    await c.prisma.warehouseIssueSheetAllocation.count({
      where: { id: credited.id },
    }),
    0,
  );
}
