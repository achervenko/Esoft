import assert from "node:assert/strict";
import { code } from "./warehouse-issues-test-context.mjs";
import { verifyPicking } from "./warehouse-issues-sheet-picking.mjs";
import { verifyOrderIssue } from "./warehouse-issues-sheet-order.mjs";

export async function verifyWarehouseIssuesSheets(context) {
  const {
    warehouse,
    fixture,
    payload,
    service,
    queries,
    sheets,
    sheetQueries,
    keeper,
    admin,
  } = context;
  const forSheet = await fixture(["20", "20"]);
  const sheet = await sheets.create(
    { name: "Задание", warehouseId: String(warehouse.id) },
    keeper.id,
  );
  const line = await sheets.addLine(
    sheet.id,
    {
      itemId: String(forSheet.item.id),
      quantity: "10",
      rowNumber: 1,
      matchingStatus: "MATCHED",
    },
    keeper.id,
  );
  await sheets.markReady(sheet.id, keeper.id);
  const sheetInput = payload(forSheet, ["3", "4"], {
    type: "ISSUE_SHEET",
    issueSheetLineId: line.id,
  });
  await assert.rejects(
    async () => service.createIssue(sheetInput, keeper.id),
    code("INVALID_WAREHOUSE_ISSUE"),
  );
  await context.pick(
    sheet.id,
    line.id,
    forSheet.balances[0].storageLocationId,
    "3",
  );
  await context.pick(
    sheet.id,
    line.id,
    forSheet.balances[1].storageLocationId,
    "4",
  );
  const results = await Promise.all([
    sheets.finalize(sheet.id, keeper.id),
    sheets.finalize(sheet.id, admin.id),
  ]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].status, "PROCESSED_WITH_SHORTAGE");
  assert.equal(
    (await sheetQueries.lines(sheet.id, {})).items[0].remainingQuantity,
    "3",
  );
  const filtered = await queries.list({
    itemId: String(forSheet.item.id),
    issueSheetId: sheet.id,
    types: "ISSUE_SHEET",
    sortBy: "quantity",
    sortOrder: "asc",
  });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].totalQuantity, "7");
  assert.equal(
    (
      await queries.list({
        issueSheetLineId: line.id,
      })
    ).total,
    1,
  );
  await verifyOrderIssue(context);
  await verifyPicking(context);
}
