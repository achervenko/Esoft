import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { summary } from "./issue-sheets.fixture.mjs";

import { verifyArchivedErrors } from "./issue-sheets-import.integration.mjs";

export async function verifyKit(c, { run }, { useDocuments }, imported) {
  const { kit, revisions } = imported;
  const sheet = await c.prisma.warehouseIssueSheet.findUniqueOrThrow({
    where: { externalId: kit.id },
    include: { lines: true },
  });
  const kitLine = sheet.lines.find((line) => line.sourceAssembly);
  const components = sheet.lines
    .filter((line) => line.kitLineId === kitLine.id)
    .sort((a, b) => a.rowNumber - b.rowNumber);
  assert.deepEqual(
    components.map((line) => line.quantity.toString()),
    ["6", "4", "2"],
  );
  assert.equal(components[0].itemId, components[1].itemId);
  assert.equal(kitLine.itemId, null);
  for (const line of [kitLine, components[0]]) {
    await assert.rejects(
      c.sheets.removeLine(String(sheet.id), String(line.id), c.keeper.id),
      (error) => error.response?.code === "WAREHOUSE_ISSUE_SHEET_KIT_STRUCTURE",
    );
  }
  assert.equal(
    await c.prisma.warehouseIssueSheetLine.count({
      where: { issueSheetId: sheet.id },
    }),
    sheet.lines.length,
  );

  assert.ok(kitLine.sourceAssembly.components[0].warehouseItemId);
  assert.equal(kitLine.sourceAssembly.components[2].warehouseItemId, null);
  await assert.rejects(
    c.sheets.markReady(String(sheet.id), c.keeper.id),
    (error) => error.response?.code === "WAREHOUSE_ISSUE_SHEET_NOT_READY",
  );
  await verifyArchivedErrors(imported);
  const manual = await c.fixture(["5"]);
  await c.sheets.updateLine(
    String(sheet.id),
    String(components[2].id),
    {
      itemId: String(manual.item.id),
      matchingStatus: "MATCHED",
      error: null,
    },
    c.keeper.id,
  );
  useDocuments([kit]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  assert.equal((await revisions()).length, 1);
  const getKitLine = () =>
    c.prisma.warehouseIssueSheetLine.findUniqueOrThrow({
      where: { id: kitLine.id },
    });
  assert.equal(
    (
      await c.prisma.warehouseIssueSheetLine.findUniqueOrThrow({
        where: { id: components[2].id },
      })
    ).itemId,
    manual.item.id,
  );
  useDocuments([{ ...kit, unused_field: { sample: false } }]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  assert.equal((await revisions()).length, 2);
  assert.equal(
    (
      await c.prisma.warehouseIssueSheetLine.findUniqueOrThrow({
        where: { id: components[2].id },
      })
    ).itemId,
    manual.item.id,
  );

  const sheetId = String(sheet.id);
  await c.sheets.markReady(sheetId, c.keeper.id);
  await c.pick(
    sheetId,
    String(components[2].id),
    manual.balances[0].storageLocationId,
    "1",
  );
  useDocuments([kit]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  const progress = () => c.sheetQueries.lines(sheetId, {});
  assert.equal(
    (await progress()).items.find(
      (line) => line.id === String(components[2].id),
    ).pickedQuantity,
    "1",
  );
  return { sheetId, kitLine, components, manual, getKitLine, progress };
}
export async function restoreFullKit(
  c,
  sourceCode,
  { run },
  { useDocuments },
  { kit, assembly },
  { manual },
) {
  await c.prisma.warehouseItemExternalLink.create({
    data: {
      sourceSystem: sourceCode,
      externalId: assembly.components[2].item_id,
      itemId: manual.item.id,
      confirmedBy: c.admin.id,
      sourceArticle: manual.item.article,
      sourceName: manual.item.name,
    },
  });
  const complete = {
    ...kit,
    id: randomUUID(),
    lines: [
      {
        ...kit.lines[0],
        quantity: 1,
        assembly: {
          ...assembly,
          components: [{ ...assembly.components[2], quantity_per_kit: 1 }],
        },
      },
    ],
  };
  useDocuments([complete]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  const full = await c.prisma.warehouseIssueSheet.findUniqueOrThrow({
    where: { externalId: complete.id },
    include: { lines: true },
  });
  const fullKit = full.lines.find((line) => line.sourceAssembly);
  await c.prisma.warehouseIssueSheetLine.deleteMany({
    where: { kitLineId: fullKit.id },
  });
  const manualParent = await c.prisma.warehouseIssueSheetLine.update({
    where: { id: fullKit.id },
    data: { itemId: manual.item.id, matchingStatus: "MATCHED", error: null },
  });
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  assert.deepEqual(
    await c.prisma.warehouseIssueSheetLine.findUniqueOrThrow({
      where: { id: fullKit.id },
    }),
    manualParent,
  );
  const fullComponent = await c.prisma.warehouseIssueSheetLine.findFirstOrThrow(
    {
      where: { kitLineId: fullKit.id },
    },
  );
  return { full, fullComponent };
}
