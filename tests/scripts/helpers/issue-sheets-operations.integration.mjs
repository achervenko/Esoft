import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyPartialKit(
  c,
  { sheetId, kitLine, components, manual, progress },
) {
  const componentId = String(components[2].id);
  const locationId = manual.balances[0].storageLocationId;
  const picked = await c.pick(sheetId, componentId, locationId, "1");
  await c.returns.returnToShelf(
    sheetId,
    componentId,
    {
      toLocationId: String(locationId),
      requestKey: randomUUID(),
      allocations: [{ allocationId: picked.allocationIds[0], quantity: "1" }],
    },
    c.keeper.id,
  );
  assert.equal(await c.balanceQuantity(manual.balances[0].id), "4");

  const target = await c.sheets.create(
    { name: "Component credit", warehouseId: String(c.warehouse.id) },
    c.keeper.id,
  );
  const targetLine = await c.sheets.addLine(
    target.id,
    {
      itemId: String(manual.item.id),
      quantity: "1",
      rowNumber: 1,
      matchingStatus: "MATCHED",
    },
    c.keeper.id,
  );
  await c.prisma.warehouseIssueSheetLine.update({
    where: { id: BigInt(targetLine.id) },
    data: { orderId: components[2].orderId },
  });
  await c.sheets.markReady(target.id, c.keeper.id);
  const repicked = await c.pick(sheetId, componentId, locationId, "1");
  await c.credits.credit(
    sheetId,
    componentId,
    {
      targetSheetId: target.id,
      targetLineId: targetLine.id,
      requestKey: randomUUID(),
      allocations: [{ allocationId: repicked.allocationIds[0], quantity: "1" }],
    },
    c.keeper.id,
  );
  assert.equal(
    (await c.sheets.finalize(target.id, c.keeper.id)).status,
    "PROCESSED",
  );

  const finished = await c.sheets.finalize(sheetId, c.keeper.id);
  assert.equal(finished.status, "PROCESSED_WITH_SHORTAGE");
  assert.deepEqual(await c.sheets.finalize(sheetId, c.keeper.id), finished);
  const issued = await c.queries.list({ issueSheetId: sheetId });
  assert.equal(issued.total, 1);
  assert.equal(issued.items[0].totalQuantity, "1");
  assert.equal(issued.items[0].issueSheet.kitRowNumber, kitLine.rowNumber);
  assert.equal(
    (await progress()).items.find(
      (line) => line.id === String(components[2].id),
    ).remainingQuantity,
    "1",
  );
}
export async function verifyFullKit(c, { full, fullComponent }) {
  const stock = await c.prisma.warehouseBalance.findFirstOrThrow({
    where: {
      itemId: fullComponent.itemId,
      storageLocation: { purpose: "STANDARD" },
    },
  });
  await c.sheets.markReady(String(full.id), c.keeper.id);
  await c.pick(
    String(full.id),
    String(fullComponent.id),
    stock.storageLocationId,
    "1",
  );
  assert.equal(
    (await c.sheets.finalize(String(full.id), c.keeper.id)).status,
    "PROCESSED",
  );
}
