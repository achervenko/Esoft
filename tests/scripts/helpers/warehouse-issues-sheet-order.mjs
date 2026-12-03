import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { code } from "./warehouse-issues-test-context.mjs";
import { createReservationFixture } from "./warehouse-reservation-fixture.mjs";
import { importFromSimulator } from "./warehouse-issues-sheet-simulator.mjs";

export async function verifyOrderIssue(c) {
  const f = await c.fixture(["10"]);
  const [balance] = f.balances;
  const { first, second, createOrder } = await createReservationFixture({
    ...c,
    actor: c.admin,
  });
  const source = await c.prisma.integrationSource.findUniqueOrThrow({
    where: { id: first.sourceId },
  });
  const warehouseId = randomUUID();
  const itemId = randomUUID();
  await c.prisma.warehouseExternalWarehouse.create({
    data: {
      sourceSystem: source.code,
      externalId: warehouseId,
      warehouseId: c.warehouse.id,
      confirmedBy: c.admin.id,
    },
  });
  await c.prisma.warehouseItemExternalLink.create({
    data: {
      sourceSystem: source.code,
      externalId: itemId,
      itemId: f.item.id,
      confirmedBy: c.admin.id,
      sourceArticle: f.item.article,
      sourceName: f.item.name,
    },
  });
  const document = {
    id: randomUUID(),
    number: "000000176",
    status: "POSTED",
    date: "2026-11-16T16:43:03",
    lines: [
      {
        rowNumber: 2,
        warehouseId,
        warehouseName: c.warehouse.name,
        itemId,
        itemArticle: f.item.article,
        itemName: f.item.name,
        unit: f.item.unit,
        itemType: "Товар",
        quantity: "8",
        orderId: first.externalId,
        orderNumber: first.number,
      },
    ],
  };
  const missingOrderId = randomUUID();
  const pending = {
    ...document,
    id: randomUUID(),
    lines: [{ ...document.lines[0], orderId: missingOrderId }],
  };
  const importSheet = (value) =>
    c.sheetImport.importDocument(value, source.code, c.keeper.id);
  const pendingSheet = await importSheet(pending);
  const closedDoc = { ...pending, id: randomUUID() };
  const closedSheet = await importSheet(closedDoc);
  await c.sheets.cancel(closedSheet.id, c.keeper.id);
  const standalone = await importSheet({ ...pending, id: randomUUID() });
  const manual = await c.fixture();
  const readLine = async (sheet) =>
    (await c.sheetQueries.lines(sheet.id, {})).items[0];
  const pendingLine = await readLine(pendingSheet);
  assert.equal(pendingLine.orderId, null);
  assert.equal(pendingLine.orderError, "Заказ 1С не найден.");
  assert.equal(pendingLine.error, null);
  await c.sheets.updateLine(
    pendingSheet.id,
    pendingLine.id,
    { itemId: String(manual.item.id), quantity: "7" },
    c.keeper.id,
  );
  const standaloneLine = await readLine(standalone);
  const manualError = "Заказ 1С не найден.";
  await c.sheets.updateLine(
    standalone.id,
    standaloneLine.id,
    { matchingStatus: "ERROR", error: manualError },
    c.keeper.id,
  );
  const lateOrder = await createOrder("late");
  await c.prisma.customerOrder.update({
    where: { id: lateOrder.id },
    data: { externalId: missingOrderId },
  });
  const restoreAudit = () =>
    c.prisma.auditLog.count({
      where: {
        entityType: "warehouse_issue_sheet",
        entityStringId: pendingSheet.id,
      },
    });
  const beforeRestore = await restoreAudit();
  assert.equal((await importSheet(pending)).status, "DRAFT");
  const restored = await readLine(pendingSheet);
  assert.equal(restored.orderId, lateOrder.id);
  assert.equal(restored.itemId, String(manual.item.id));
  assert.equal(restored.quantity, "7");
  assert.equal(restored.matchingStatus, "MATCHED");
  assert.equal(restored.error, null);
  assert.equal(restored.orderError, null);
  assert.equal(await restoreAudit(), beforeRestore + 1);
  await importSheet(pending);
  assert.equal(await restoreAudit(), beforeRestore + 1);
  assert.equal((await importSheet(closedDoc)).status, "CANCELLED");
  assert.equal((await readLine(closedSheet)).orderId, null);
  assert.deepEqual(await c.sheets.restoreOrders(standalone.id, c.keeper.id), {
    restored: 1,
  });
  const blocked = await readLine(standalone);
  assert.equal(blocked.orderId, lateOrder.id);
  assert.equal(blocked.orderError, null);
  assert.equal(blocked.error, manualError);
  assert.equal(blocked.matchingStatus, "ERROR");
  await assert.rejects(
    c.sheets.markReady(standalone.id, c.keeper.id),
    code("WAREHOUSE_ISSUE_SHEET_NOT_READY"),
  );
  assert.deepEqual(await c.sheets.restoreOrders(standalone.id, c.keeper.id), {
    restored: 0,
  });

  const activeDocument = { ...document, id: randomUUID() };
  const active = await importSheet(activeDocument);
  const activeLine = await readLine(active);
  await c.pick(active.id, activeLine.id, balance.storageLocationId, "1");
  const remoteOrders = [randomUUID(), randomUUID()];
  const revision = {
    ...activeDocument,
    lines: [
      ...activeDocument.lines,
      ...remoteOrders.map((orderId, index) => ({
        ...document.lines[0],
        rowNumber: index + 3,
        quantity: "1",
        orderId,
      })),
    ],
  };
  assert.equal((await importSheet(revision)).status, "IN_PROGRESS");
  const activeLines = async () =>
    (await c.sheetQueries.lines(active.id, {})).items;
  assert.deepEqual(
    (await activeLines()).map(({ orderId }) => orderId),
    [first.id, null, null],
  );
  const createLate = async (externalId) => {
    const order = await createOrder("late-active");
    return c.prisma.customerOrder.update({
      where: { id: order.id },
      data: { externalId },
    });
  };
  const lateInImport = await createLate(remoteOrders[0]);
  assert.equal((await importSheet(revision)).status, "IN_PROGRESS");
  const lateOnDemand = await createLate(remoteOrders[1]);
  assert.deepEqual(await c.sheets.restoreOrders(active.id, c.keeper.id), {
    restored: 1,
  });
  const [picked, importedOrder, restoredOrder] = await activeLines();
  assert.equal(picked.id, activeLine.id);
  assert.equal(picked.pickedQuantity, "1");
  assert.equal(importedOrder.orderId, lateInImport.id);
  assert.equal(restoredOrder.orderId, lateOnDemand.id);
  assert.deepEqual(await c.sheets.restoreOrders(active.id, c.keeper.id), {
    restored: 0,
  });
  await c.returns.returnToShelf(
    active.id,
    picked.id,
    {
      toLocationId: String(balance.storageLocationId),
      allocations: [{ allocationId: picked.allocations[0].id, quantity: "1" }],
      requestKey: randomUUID(),
    },
    c.keeper.id,
  );

  const imported = await importFromSimulator(c, source.code, document);
  assert.equal(
    (await c.sheetImport.importDocument(document, source.code, c.keeper.id)).id,
    imported.id,
  );
  const [line] = (await c.sheetQueries.lines(imported.id, {})).items;
  assert.equal(line.orderId, first.id);
  assert.equal(line.externalOrderId, first.externalId);
  const manuallyMatched = await c.fixture();
  await c.sheets.updateLine(
    imported.id,
    line.id,
    { itemId: String(manuallyMatched.item.id) },
    c.keeper.id,
  );
  const auditCount = () =>
    c.prisma.auditLog.count({
      where: {
        entityType: "warehouse_issue_sheet",
        entityStringId: imported.id,
      },
    });
  for (const status of ["DRAFT", "READY"]) {
    if (status === "READY") await c.sheets.markReady(imported.id, c.keeper.id);
    const before = await auditCount();
    const replay = await c.sheetImport.importDocument(
      document,
      source.code,
      c.keeper.id,
    );
    assert.equal(replay.id, imported.id);
    assert.equal(replay.status, status);
    assert.equal(
      (await c.sheetQueries.lines(imported.id, {})).items[0].itemId,
      String(manuallyMatched.item.id),
    );
    assert.equal(await auditCount(), before);
  }
  await c.sheets.updateLine(
    imported.id,
    line.id,
    { itemId: String(f.item.id) },
    c.keeper.id,
  );
  await c.sheets.markReady(imported.id, c.keeper.id);

  const reserve = (order, quantity) =>
    c.prisma.warehouseReservation.create({
      data: {
        id: randomUUID(),
        orderId: order.id,
        itemId: f.item.id,
        quantity,
        allocations: {
          create: {
            id: randomUUID(),
            locationId: balance.storageLocationId,
            quantity,
          },
        },
      },
    });
  const own = await reserve(first, "3");
  const other = await reserve(second, "4");
  const stored = async (id) =>
    await c.prisma.warehouseReservation.findUniqueOrThrow({
      where: { id },
      include: { allocations: true },
    });
  await assert.rejects(
    c.pick(imported.id, line.id, balance.storageLocationId, "7"),
    code("WAREHOUSE_ISSUE_SHEET_PICK_INSUFFICIENT"),
  );
  assert.equal(await c.balanceQuantity(balance.id), "10");
  assert.equal((await stored(own.id)).quantity.toString(), "3");
  await c.pick(imported.id, line.id, balance.storageLocationId, "6");
  assert.equal(await c.balanceQuantity(balance.id), "4");
  assert.equal((await stored(own.id)).quantity.toString(), "3");
  assert.equal((await stored(other.id)).quantity.toString(), "4");
  assert.equal(
    (await stored(other.id)).allocations[0].quantity.toString(),
    "4",
  );
  assert.equal(
    (await c.sheetImport.importDocument(document, source.code, c.keeper.id))
      .status,
    "IN_PROGRESS",
  );
  const beforeRevision = (await c.sheetQueries.lines(imported.id, {})).items[0];
  const revised = await c.sheetImport.importDocument(
    {
      ...document,
      lines: [
        { ...document.lines[0], rowNumber: 1, quantity: "1" },
        { ...document.lines[0], quantity: "9" },
      ],
    },
    source.code,
    c.keeper.id,
  );
  assert.ok(revised.sourceWarning);
  const pickedLine = (await c.sheetQueries.lines(imported.id, {})).items.find(
    ({ id }) => id === line.id,
  );
  assert.equal(pickedLine.rowNumber, 2);
  assert.equal(pickedLine.pickedQuantity, "6");
  assert.deepEqual(pickedLine.allocations, beforeRevision.allocations);
  assert.equal(pickedLine.remainingQuantity, "9");
  const safeDecrease = {
    ...document,
    lines: [
      { ...document.lines[0], rowNumber: 1, quantity: "1" },
      { ...document.lines[0], quantity: "6" },
    ],
  };
  assert.match(
    (await importSheet(safeDecrease)).sourceWarning,
    /позиции или количества/,
  );
  const withoutUnpicked = {
    ...safeDecrease,
    lines: safeDecrease.lines.slice(1),
  };
  assert.match(
    (await importSheet(withoutUnpicked)).sourceWarning,
    /позиции или количества/,
  );
  const assertPickUnchanged = async () => {
    const [current] = (await c.sheetQueries.lines(imported.id, {})).items;
    assert.equal(current.id, line.id);
    assert.equal(current.pickedQuantity, "6");
    assert.deepEqual(current.allocations, beforeRevision.allocations);
  };
  await assertPickUnchanged();
  const otherWarehouse = await c.prisma.warehouse.create({
    data: { name: `Revision test ${randomUUID()}` },
  });
  const otherWarehouseExternalId = randomUUID();
  await c.prisma.warehouseExternalWarehouse.create({
    data: {
      sourceSystem: source.code,
      externalId: otherWarehouseExternalId,
      warehouseId: otherWarehouse.id,
      confirmedBy: c.admin.id,
    },
  });
  for (const change of [
    { unit: "кг" },
    { orderId: second.externalId },
    { warehouseId: otherWarehouseExternalId },
  ]) {
    await assert.rejects(
      importSheet({
        ...withoutUnpicked,
        lines: [{ ...withoutUnpicked.lines[0], ...change }],
      }),
      code("WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT"),
    );
    await assertPickUnchanged();
    assert.equal((await importSheet(withoutUnpicked)).hasSourceConflict, false);
  }

  const differentItem = randomUUID();
  const differentStock = await c.fixture();
  await c.prisma.warehouseItemExternalLink.create({
    data: {
      sourceSystem: source.code,
      externalId: differentItem,
      itemId: differentStock.item.id,
      confirmedBy: c.admin.id,
      sourceArticle: differentStock.item.article,
      sourceName: differentStock.item.name,
    },
  });
  for (const [product, order, warning] of [
    [itemId, first.externalId, true],
    [differentItem, first.externalId, false],
    [itemId, second.externalId, false],
  ]) {
    const next = await importSheet({
      ...document,
      id: randomUUID(),
      lines: [{ ...document.lines[0], itemId: product, orderId: order }],
    });
    assert.equal(Boolean(next.sourceWarning), warning);
  }
  await assertPickUnchanged();
  const decreased = {
    ...document,
    lines: [{ ...document.lines[0], quantity: "5" }],
  };
  await assert.rejects(
    c.sheetImport.importDocument(decreased, source.code, c.keeper.id),
    code("WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT"),
  );
  const conflict = await c.conflicts.open(imported.id, c.keeper.id);
  assert.deepEqual(conflict.blockers, [
    { lineId: line.id, picked: "6", returnQuantity: "1" },
  ]);
  await assert.rejects(
    c.conflicts.resolve(imported.id, c.keeper.id, conflict.revision, "ACCEPT"),
    code("WAREHOUSE_ISSUE_SHEET_RETURN_REQUIRED"),
  );
  const free = pickedLine.allocations.find(
    (allocation) => !allocation.reservationId,
  );
  await c.returns.returnToShelf(
    imported.id,
    line.id,
    {
      toLocationId: String(balance.storageLocationId),
      requestKey: randomUUID(),
      allocations: [{ allocationId: free.id, quantity: "1" }],
    },
    c.keeper.id,
  );
  await c.conflicts.resolve(
    imported.id,
    c.keeper.id,
    conflict.revision,
    "ACCEPT",
  );
  assert.equal(
    (await c.sheetQueries.lines(imported.id, {})).items[0].pickedQuantity,
    "5",
  );
  assert.equal(
    (await c.sheets.finalize(imported.id, c.keeper.id)).status,
    "PROCESSED",
  );
  assert.equal((await stored(own.id)).quantity.toString(), "0");
  assert.equal((await stored(own.id)).allocations.length, 0);
  assert.equal((await stored(other.id)).quantity.toString(), "4");
}
