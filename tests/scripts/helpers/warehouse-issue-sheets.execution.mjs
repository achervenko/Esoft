import assert from "node:assert/strict";
import { code } from "./warehouse-issue-sheets-test-context.mjs";

export async function verifyIssueSheetsExecution(context) {
  const {
    prisma,
    service,
    queries,
    issueQueries,
    actor,
    item,
    location,
    create,
    add,
    pick,
    assembly,
    seedHistoricalIssue,
    stockQuantity,
  } = context;
  const sheet = await create("100%_Лист");
  const line = await add(sheet);
  assert.equal((await queries.findOne(sheet.id)).status, "DRAFT");
  await service.addLine(sheet.id, { rowNumber: 2, quantity: "1" }, actor.id);
  await seedHistoricalIssue(line, "8");
  await pick(sheet, line, "7");
  assert.equal((await queries.findOne(sheet.id)).status, "IN_PROGRESS");
  await assert.rejects(
    service.updateLine(sheet.id, line.id, { quantity: "21" }, actor.id),
    code("WAREHOUSE_ISSUE_SHEET_LINE_STARTED"),
  );
  const listProgress = async () => {
    const { items } = await queries.list({
      warehouseId: String(location.warehouseId),
    });
    const row = items.find(({ id }) => id === sheet.id);
    return [row.collectedQuantity, row.totalQuantity];
  };
  assert.deepEqual(await listProgress(), ["15", "21"]);
  const shortage = await service.finalize(sheet.id, actor.id);
  assert.deepEqual(await listProgress(), ["15", "21"]);
  assert.equal(shortage.status, "PROCESSED_WITH_SHORTAGE");
  assert.equal(shortage.processedByUserId, actor.id);
  const collected = await issueQueries.list({ issueSheetId: sheet.id });
  assert.equal(collected.total, 2);
  const history = collected.items.find(
    ({ totalQuantity }) => totalQuantity === "7",
  );
  assert.deepEqual(history.issuedBy, { id: actor.id, name: actor.name });
  assert.deepEqual(history.issueSheet, {
    id: sheet.id,
    name: sheet.name,
    rowNumber: 1,
  });
  assert.equal(history.warehouse.id, String(location.warehouseId));
  assert.deepEqual(history.positions[0].item, {
    id: String(item.id),
    article: item.article,
    name: item.name,
    unit: item.unit,
  });
  assert.equal(history.positions[0].location.id, String(assembly.id));
  assert.equal(
    history.positions[0].location.warehouse.id,
    history.warehouse.id,
  );
  assert.doesNotThrow(() => JSON.stringify(history));
  const found = await issueQueries.list({
    warehouseId: String(location.warehouseId),
    search: item.article,
  });
  assert.equal(found.total, 2);
  assert.deepEqual(await issueQueries.get(history.id), history);
  const progress = (await queries.lines(sheet.id, {})).items[0];
  assert.equal(progress.issuedQuantity, "15");
  assert.equal(progress.pickedQuantity, "0");
  assert.equal(progress.remainingQuantity, "5");
  assert.equal(progress.executionState, "PARTIAL");
  assert.equal(progress.sourceArticle, "Original");
  const auditCount = await prisma.auditLog.count();
  assert.deepEqual(await service.finalize(sheet.id, actor.id), shortage);
  assert.equal(await prisma.auditLog.count(), auditCount);
  assert.equal(await stockQuantity(), "85");
  await assert.rejects(
    pick(sheet, line, "1"),
    code("WAREHOUSE_ISSUE_SHEET_STATE"),
  );
  await assert.rejects(
    service.removeLine(sheet.id, line.id, actor.id),
    code("WAREHOUSE_ISSUE_SHEET_CLOSED"),
  );

  const complete = await create("Полный");
  const completeLine = await add(complete, "2.125");
  await service.markReady(complete.id, actor.id);
  await pick(complete, completeLine, "1.125");
  await pick(complete, completeLine, "1");
  assert.equal(
    (await service.finalize(complete.id, actor.id)).status,
    "PROCESSED",
  );
  assert.equal(
    (await queries.lines(complete.id, { executionState: "COMPLETED" })).items[0]
      .remainingQuantity,
    "0",
  );
  const noIssue = await create("Нулевая выдача");
  await add(noIssue, "4");
  await service.markReady(noIssue.id, actor.id);
  assert.equal(
    (await service.finalize(noIssue.id, actor.id)).status,
    "PROCESSED_WITH_SHORTAGE",
  );
}
