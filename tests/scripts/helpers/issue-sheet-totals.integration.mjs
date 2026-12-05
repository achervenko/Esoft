import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { code } from "./warehouse-issue-sheets-test-context.mjs";

export async function verifyIssueSheetTotals(c) {
  const other = await c.prisma.user.create({
    data: {
      id: randomUUID(),
      name: "Second keeper",
      email: `${randomUUID()}@test.invalid`,
      role: "storekeeper",
    },
  });
  const sheet = await c.create("Итоги с двумя кладовщиками");
  const line = await c.add(sheet);
  const picked = await c.pick(sheet, line, "7");
  const totals = () => c.queries.totals(sheet.id, c.actor.id);
  const first = await totals();
  assert.equal(first.lines[0].pickedQuantity, "7");
  await c.returns.returnToShelf(
    sheet.id,
    line.id,
    {
      toLocationId: String(c.location.id),
      requestKey: randomUUID(),
      allocations: [{ allocationId: picked.allocationIds[0], quantity: "2" }],
    },
    other.id,
  );
  const changed = code("WAREHOUSE_ISSUE_SHEET_TOTALS_CHANGED");
  await assert.rejects(
    c.service.finalize(sheet.id, c.actor.id, first.version),
    changed,
  );
  const second = await totals();
  assert.equal(second.lines[0].pickedQuantity, "5");
  assert.equal(
    (await c.issueQueries.list({ issueSheetId: sheet.id })).total,
    0,
  );
  await c.pick(sheet, line, "1", other.id);
  await assert.rejects(
    c.service.finalize(sheet.id, c.actor.id, second.version),
    changed,
  );
  const third = await totals();
  assert.equal(third.lines[0].pickedQuantity, "6");
  assert.equal(
    (await c.issueQueries.list({ issueSheetId: sheet.id })).total,
    0,
  );
  const completed = await c.service.finalize(
    sheet.id,
    c.actor.id,
    third.version,
  );
  assert.deepEqual(
    await c.service.finalize(sheet.id, c.actor.id, third.version),
    completed,
  );
  assert.equal(
    (await c.issueQueries.list({ issueSheetId: sheet.id })).total,
    1,
  );
  assert.equal(
    (await c.issueQueries.list({ issueSheetId: sheet.id })).items[0]
      .totalQuantity,
    "6",
  );
}

export async function verifyPickItemRevision(c) {
  const other = await c.prisma.user.create({
    data: {
      id: randomUUID(),
      name: "Second keeper",
      email: `${randomUUID()}@test.invalid`,
      role: "storekeeper",
    },
  });
  const sheet = await c.create("Отбор после пересопоставления");
  const line = await c.add(sheet);
  const request = {
    itemId: String(c.item.id),
    fromLocationId: String(c.location.id),
    quantity: "1",
    requestKey: randomUUID(),
  };
  const replacementBalance = await c.prisma.warehouseBalance.create({
    data: {
      itemId: c.otherItem.id,
      storageLocationId: c.location.id,
      quantity: "3",
    },
  });
  await c.prisma.warehouseItem.update({
    where: { id: c.item.id },
    data: { isActive: false },
  });
  const updated = await c.service.updateLine(
    sheet.id,
    line.id,
    {
      itemId: String(c.otherItem.id),
      matchingStatus: "MATCHED",
      error: null,
    },
    other.id,
  );
  assert.equal(updated.id, line.id);
  const send = (input) => c.picking.pick(sheet.id, line.id, input, c.actor.id);
  await assert.rejects(
    send(request),
    code("WAREHOUSE_ISSUE_SHEET_ITEM_CHANGED"),
  );
  const replacementQuantity = async () =>
    (
      await c.prisma.warehouseBalance.findUniqueOrThrow({
        where: { id: replacementBalance.id },
      })
    ).quantity.toString();
  assert.equal(await replacementQuantity(), "3");
  assert.equal(
    (await c.queries.lines(sheet.id, {})).items[0].pickedQuantity,
    "0",
  );
  const fresh = {
    ...request,
    itemId: updated.itemId,
    requestKey: randomUUID(),
  };
  const result = await send(fresh);
  assert.deepEqual(await send(fresh), result);
  await assert.rejects(
    send({ ...fresh, itemId: request.itemId }),
    code("WAREHOUSE_ISSUE_SHEET_PICK_REQUEST_CONFLICT"),
  );
  assert.equal(await replacementQuantity(), "2");
}
