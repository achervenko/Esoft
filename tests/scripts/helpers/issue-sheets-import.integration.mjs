import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { summary } from "./issue-sheets.fixture.mjs";

export async function verifyPagination(
  c,
  row,
  other,
  { run },
  { setResponse },
) {
  const firstPage = Array.from({ length: 50 }, () => ({
    ...row,
    id: randomUUID(),
  }));
  setResponse((start) =>
    start === 1
      ? { Start_number: 1, Total_number: 51, data: firstPage }
      : { Start_number: 51, Total_number: 52, data: [other] },
  );
  assert.equal((await run()).errorCode, "ONE_C_INVOICES_INCOMPLETE");
  assert.equal(
    await c.prisma.warehouseIssueSheet.count({
      where: { externalId: { in: firstPage.map(({ id }) => id) } },
    }),
    0,
  );
  const archive = c.prisma.warehouseIssueSheetSourceSnapshot;
  assert.equal(
    await archive.count({
      where: { externalId: { in: firstPage.map(({ id }) => id) } },
    }),
    0,
  );
}
export async function importKit(c, sourceCode, row, { run }, { useDocuments }) {
  const archive = c.prisma.warehouseIssueSheetSourceSnapshot;
  const assembly = {
    id: randomUUID(),
    number: "0000-000043",
    date: row.date,
    components: [
      { ...row.lines[0], quantity_per_kit: 3 },
      { ...row.lines[0], quantity_per_kit: 2 },
      { ...row.lines[0], item_id: randomUUID(), quantity_per_kit: 1 },
    ],
  };
  const kit = {
    ...row,
    id: randomUUID(),
    unused_field: { sample: true },
    lines: [
      { ...row.lines[0], item_id: randomUUID(), quantity: 2, assembly },
      { ...row.lines[0], row_no: row.lines[0].row_no + 1, quantity: 1 },
    ],
  };
  const canceled = { ...kit, id: randomUUID(), status: "CANCELED" };
  const malformed = { ...kit, id: randomUUID(), lines: null };
  const noWarehouse = {
    ...kit,
    id: randomUUID(),
    lines: [{ ...kit.lines[0], warehouse_id: randomUUID() }],
  };
  useDocuments([kit, canceled, malformed, noWarehouse]);
  assert.deepEqual(summary(await run()), ["PARTIAL_FAILURE", 4, 2, 1, 1]);
  const revisions = () =>
    archive.findMany({
      where: { externalId: kit.id, sourceSystem: sourceCode },
      orderBy: { id: "asc" },
    });
  const [initial] = await revisions();
  assert.deepEqual(initial.payload, kit);
  assert.equal(initial.document.lines[0].assembly.components[0].quantity, "6");
  return {
    archive,
    assembly,
    kit,
    canceled,
    malformed,
    noWarehouse,
    revisions,
  };
}
export async function verifyArchivedErrors({
  archive,
  canceled,
  malformed,
  noWarehouse,
}) {
  for (const [entry, errorCode] of [
    [canceled, null],
    [malformed, "ONE_C_ISSUE_SHEETS_RESPONSE_INVALID"],
    [noWarehouse, "WAREHOUSE_ISSUE_SHEET_WAREHOUSE_UNMAPPED"],
  ]) {
    const saved = await archive.findFirstOrThrow({
      where: { externalId: entry.id },
    });
    assert.deepEqual(saved.payload, entry);
    assert.equal(saved.errorCode, errorCode);
  }
}
export async function verifyKitConflict(
  c,
  { run },
  { useDocuments },
  { kit, assembly, revisions },
  { sheetId, kitLine, getKitLine },
) {
  const changed = {
    ...kit,
    lines: [
      {
        ...kit.lines[0],
        assembly: { ...assembly, components: assembly.components.slice(0, 2) },
      },
    ],
  };
  useDocuments([changed]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  const history = await revisions();
  assert.equal(history.length, 3);
  assert.deepEqual(history[2].payload, changed);
  assert.equal(history[2].errorCode, "WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT");
  assert.deepEqual((await getKitLine()).sourceAssembly, kitLine.sourceAssembly);
  const code = (expected) => (error) => error.response?.code === expected;
  await assert.rejects(
    c.sheets.finalize(sheetId, c.keeper.id),
    code("WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT"),
  );
  for (const action of ["markReady", "cancel", "restoreOrders"]) {
    await assert.rejects(
      c.sheets[action](sheetId, c.keeper.id),
      code("WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT"),
    );
  }
  assert.equal((await c.sheetQueries.findOne(sheetId)).status, "IN_PROGRESS");
  const first = await c.conflicts.open(sheetId, c.keeper.id);
  assert.ok(
    first.changes.some(
      ({ before, after }) =>
        before?.kit === kitLine.sourceName &&
        before.quantity === "2" &&
        after === null,
    ),
  );
  await assert.rejects(
    c.conflicts.open(sheetId, c.admin.id),
    code("WAREHOUSE_ISSUE_SHEET_CONFLICT_BUSY"),
  );
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  await c.conflicts.open(sheetId, c.keeper.id, first.revision);
  useDocuments([{ ...changed, number: changed.number + "-2" }]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  await assert.rejects(
    c.conflicts.resolve(sheetId, c.keeper.id, first.revision, "KEEP", "Test"),
    code("WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED"),
  );
  const next = await c.conflicts.open(sheetId, c.keeper.id);
  await assert.rejects(
    c.conflicts.resolve(sheetId, c.keeper.id, next.revision, "KEEP"),
    code("WAREHOUSE_ISSUE_SHEET_CONFLICT_REASON"),
  );
  await c.conflicts.resolve(
    sheetId,
    c.keeper.id,
    next.revision,
    "KEEP",
    "Сохраняем собранное.",
  );
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  assert.equal(
    (await c.sheetQueries.findOne(sheetId)).hasSourceConflict,
    false,
  );

  const acceptedKeep = { ...changed, number: changed.number + "-2" };
  const thirdVersion = { ...changed, number: changed.number + "-3" };
  const allocations = () =>
    c.prisma.warehouseIssueSheetAllocation.findMany({
      where: { line: { issueSheetId: BigInt(sheetId) } },
      orderBy: { id: "asc" },
    });
  const beforeReplay = await allocations();
  assert.ok(beforeReplay.length);
  useDocuments([thirdVersion]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  const third = await c.conflicts.open(sheetId, c.keeper.id);
  await assert.rejects(
    c.conflicts.open(sheetId, c.admin.id),
    code("WAREHOUSE_ISSUE_SHEET_CONFLICT_BUSY"),
  );

  useDocuments([acceptedKeep]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  assert.equal(
    (await c.sheetQueries.findOne(sheetId, c.admin.id)).hasSourceConflict,
    false,
  );
  await assert.rejects(
    c.conflicts.resolve(sheetId, c.keeper.id, third.revision, "KEEP", "Test"),
    code("WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED"),
  );
  assert.deepEqual(await allocations(), beforeReplay);

  const latest = { ...changed, number: changed.number + "-4" };
  useDocuments([latest]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  const current = await c.conflicts.open(sheetId, c.admin.id);
  assert.equal(current.document.number, latest.number);
  await c.conflicts.resolve(
    sheetId,
    c.admin.id,
    current.revision,
    "KEEP",
    "Сохраняем собранное.",
  );
  assert.equal(
    (await c.sheetQueries.findOne(sheetId)).hasSourceConflict,
    false,
  );
  assert.deepEqual(await allocations(), beforeReplay);
}

export async function verifyQuietSourceChanges(
  c,
  row,
  { run },
  { useDocuments },
) {
  const document = { ...row, id: randomUUID() };
  const lookup = () =>
    c.prisma.warehouseIssueSheet.findUniqueOrThrow({
      where: { externalId: document.id },
    });
  const apply = async (version) => {
    useDocuments([version]);
    assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  };

  await apply(document);
  const original = await lookup();
  await apply({ ...document, status: "CANCELED", lines: [] });
  assert.equal((await lookup()).status, "CANCELLED");
  await apply(document);
  assert.equal((await lookup()).status, "DRAFT");
  assert.equal((await lookup()).id, original.id);

  const firstLine = await c.prisma.warehouseIssueSheetLine.findFirstOrThrow({
    where: { issueSheetId: original.id },
  });
  // Returning the entire pick leaves the sheet in progress without allocations.
  await c.prisma.warehouseIssueSheet.update({
    where: { id: original.id },
    data: { status: "IN_PROGRESS" },
  });
  const amended = {
    ...document,
    lines: [{ ...document.lines[0], quantity: Number(firstLine.quantity) + 1 }],
  };
  await apply(amended);
  assert.equal((await lookup()).status, "DRAFT");
  assert.equal(
    (
      await c.prisma.warehouseIssueSheetLine.findUniqueOrThrow({
        where: { id: firstLine.id },
      })
    ).quantity.toString(),
    String(amended.lines[0].quantity),
  );

  await c.prisma.warehouseIssueSheet.update({
    where: { id: original.id },
    data: { status: "IN_PROGRESS" },
  });
  await apply({ ...amended, status: "CANCELED" });
  assert.equal((await lookup()).status, "CANCELLED");

  await apply(document);
  const sheetId = String(original.id);
  const [line] = (await c.sheetQueries.lines(sheetId, {})).items;
  const balance = await c.prisma.warehouseBalance.findFirstOrThrow({
    where: {
      itemId: BigInt(line.itemId),
      storageLocation: { purpose: "STANDARD" },
    },
  });
  const previousBalance = await c.balanceQuantity(balance.id);
  await c.sheets.markReady(sheetId, c.keeper.id);
  const picked = await c.pick(sheetId, line.id, balance.storageLocationId, "1");
  await apply({ ...document, status: "CANCELED", lines: [] });
  assert.equal((await c.sheetQueries.findOne(sheetId)).hasSourceConflict, true);
  const pendingCancellation = (await lookup()).sourceConflict;
  const conflict = await c.conflicts.open(sheetId, c.keeper.id);
  await assert.rejects(
    c.conflicts.resolve(
      sheetId,
      c.keeper.id,
      conflict.revision,
      "ACCEPT_CANCEL",
    ),
    (error) => error.response?.code === "WAREHOUSE_ISSUE_SHEET_RETURN_REQUIRED",
  );
  const returnInput = {
    toLocationId: String(balance.storageLocationId),
    requestKey: randomUUID(),
    allocations: [{ allocationId: picked.allocationIds[0], quantity: "1" }],
  };
  await assert.rejects(
    c.returns.returnToShelf(
      sheetId,
      line.id,
      { ...returnInput, revision: "obsolete" },
      c.keeper.id,
    ),
    (error) =>
      error.response?.code === "WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED",
  );
  await c.returns.returnToShelf(
    sheetId,
    line.id,
    { ...returnInput, revision: conflict.revision },
    c.keeper.id,
  );
  await c.conflicts.resolve(
    sheetId,
    c.keeper.id,
    conflict.revision,
    "ACCEPT_CANCEL",
  );
  assert.equal((await lookup()).status, "CANCELLED");
  assert.equal(await c.balanceQuantity(balance.id), previousBalance);

  await apply(document);
  const [reopened] = (await c.sheetQueries.lines(sheetId, {})).items;
  await c.sheets.markReady(sheetId, c.keeper.id);
  const issueShelf = await c.prisma.warehouseStorageLocation.create({
    data: {
      name: "Cancellation regression shelf",
      warehouseId: c.warehouse.id,
    },
  });
  await c.prisma.warehouseBalance.create({
    data: {
      itemId: BigInt(reopened.itemId),
      storageLocationId: issueShelf.id,
      quantity: "1",
    },
  });
  await c.pick(sheetId, reopened.id, issueShelf.id, "1");
  const finalized = await c.sheets.finalize(sheetId, c.keeper.id);
  const issued = await c.queries.list({ issueSheetId: sheetId });
  assert.equal(issued.total, 1);
  assert.equal(
    await c.prisma.warehouseIssueSheetAllocation.count({
      where: { line: { issueSheetId: original.id } },
    }),
    0,
  );
  await c.prisma.warehouseIssueSheet.update({
    where: { id: original.id },
    data: { sourceConflict: pendingCancellation },
  });
  const afterIssue = await c.conflicts.open(sheetId, c.keeper.id);
  await assert.rejects(
    c.conflicts.resolve(
      sheetId,
      c.keeper.id,
      afterIssue.revision,
      "ACCEPT_CANCEL",
    ),
    (error) =>
      error.response?.code === "WAREHOUSE_ISSUE_SHEET_CANCEL_AFTER_ISSUE",
  );
  assert.equal((await lookup()).status, finalized.status);
  assert.deepEqual(await c.queries.list({ issueSheetId: sheetId }), issued);
  const updatedAfterIssue = {
    ...document,
    number: document.number + "-issued",
  };
  await apply(updatedAfterIssue);
  const canceledAfterIssue = { ...document, status: "CANCELED", lines: [] };
  await apply(canceledAfterIssue);
  await apply(updatedAfterIssue);
  const notifications = await c.prisma.notification.findMany({
    where: {
      type: "warehouse.issue-sheet.changed-after-issue",
      targetPath: `#/warehouse/issue-sheets/${sheetId}`,
    },
    include: { recipients: true },
  });
  assert.equal(notifications.length, 2);
  assert.ok(
    notifications.every((notice) =>
      notice.recipients.some(({ userId }) => userId === c.keeper.id),
    ),
  );
  assert.equal((await lookup()).name, finalized.name);
  assert.equal((await lookup()).status, finalized.status);
  assert.deepEqual(await c.queries.list({ issueSheetId: sheetId }), issued);
}
