import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { summary } from "./issue-sheets.fixture.mjs";

export async function verifyManualMatches(
  c,
  sourceSystem,
  row,
  { run },
  { useDocuments },
) {
  const externalItem = randomUUID();
  const ordinary = {
    ...row.lines[0],
    row_no: 1,
    item_id: externalItem,
    quantity: 3,
  };
  const kit = (rowNo) => ({
    ...ordinary,
    row_no: rowNo,
    item_id: randomUUID(),
    quantity: 1,
    assembly: {
      id: randomUUID(),
      number: "ASSEMBLY-" + rowNo,
      date: row.date,
      components: [{ ...ordinary, quantity_per_kit: 2 }],
    },
  });
  const document = {
    ...row,
    id: randomUUID(),
    lines: [ordinary, { ...ordinary, row_no: 2 }, kit(3), kit(4)],
  };
  const apply = async (version) => {
    useDocuments([version]);
    assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  };
  await apply(document);
  const sheet = await c.prisma.warehouseIssueSheet.findUniqueOrThrow({
    where: { externalId: document.id },
  });
  const sheetId = String(sheet.id);
  const list = () =>
    c.prisma.warehouseIssueSheetLine.findMany({
      where: { issueSheetId: sheet.id },
      orderBy: { rowNumber: "asc" },
    });
  const current = await list();
  const working = current.filter((entry) => entry.sourceAssembly === null);
  const manual = [];
  for (const entry of working) {
    const stock = await c.fixture(["5"]);
    manual.push(stock);
    await c.sheets.updateLine(
      sheetId,
      String(entry.id),
      {
        itemId: String(stock.item.id),
        matchingStatus: "MATCHED",
        error: null,
      },
      c.keeper.id,
    );
  }
  const links = () =>
    c.prisma.warehouseItemExternalLink.findMany({
      where: { sourceSystem, externalId: externalItem },
    });
  assert.deepEqual(await links(), []);
  const assertMatches = async (
    expected = working.map((entry, index) => [entry.id, manual[index].item.id]),
  ) => {
    const actual = await list();
    for (const [id, itemId] of expected)
      assert.equal(actual.find((entry) => entry.id === id)?.itemId, itemId);
  };
  await apply(document);
  await assertMatches();

  // Simulate records created before source UUIDs and the manual marker were stored.
  await c.prisma.warehouseIssueSheetLine.updateMany({
    where: { issueSheetId: sheet.id },
    data: { externalItemId: null, manualItemMatch: false },
  });
  const automatic = await c.fixture(["5"]);
  await c.prisma.warehouseItemExternalLink.create({
    data: {
      sourceSystem,
      externalId: externalItem,
      itemId: automatic.item.id,
      confirmedBy: c.admin.id,
      sourceArticle: automatic.item.article,
      sourceName: automatic.item.name,
    },
  });
  const renamed = { ...document, number: document.number + "-manual" };
  await apply(renamed);
  await assertMatches();
  const changed = {
    ...renamed,
    lines: [{ ...ordinary, quantity: 4 }, ...renamed.lines.slice(1)],
  };
  await apply(changed);
  await assertMatches();
  assert.equal(
    (await list())
      .find((entry) => entry.id === working[0].id)
      .quantity.toString(),
    "4",
  );
  await c.pick(
    sheetId,
    String(working[0].id),
    manual[0].balances[0].storageLocationId,
    "1",
  );
  await c.pick(
    sheetId,
    String(working[2].id),
    manual[2].balances[0].storageLocationId,
    "1",
  );
  const allocations = () =>
    c.prisma.warehouseIssueSheetAllocation.findMany({
      where: { lineId: { in: [working[0].id, working[2].id] } },
      orderBy: { id: "asc" },
    });
  const picked = await allocations();
  const started = { ...changed, number: changed.number + "-started" };
  await apply(started);
  await apply(started);
  await assertMatches();
  assert.deepEqual(await allocations(), picked);
  assert.equal(
    (await c.sheetQueries.findOne(sheetId)).hasSourceConflict,
    false,
  );

  const replacement = {
    ...started,
    lines: [
      started.lines[0],
      { ...started.lines[1], item_id: randomUUID() },
      ...started.lines.slice(2),
    ],
  };
  await apply(replacement);
  await assertMatches(
    working.flatMap((entry, index) =>
      index === 1 ? [] : [[entry.id, manual[index].item.id]],
    ),
  );
  assert.equal(
    (await list()).find((entry) => entry.rowNumber === 2).itemId,
    null,
  );
  assert.deepEqual(await allocations(), picked);
  const replacementItem = randomUUID();
  await c.prisma.warehouseItemExternalLink.create({
    data: {
      sourceSystem,
      externalId: replacementItem,
      itemId: manual[0].item.id,
      confirmedBy: c.admin.id,
      sourceArticle: manual[0].item.article,
      sourceName: manual[0].item.name,
    },
  });
  await apply({
    ...replacement,
    lines: [
      { ...replacement.lines[0], item_id: replacementItem },
      ...replacement.lines.slice(1),
    ],
  });
  assert.equal((await c.sheetQueries.findOne(sheetId)).hasSourceConflict, true);
  assert.deepEqual(await allocations(), picked);
}

export async function verifyRevisionWarnings(
  c,
  sourceSystem,
  row,
  { run },
  { useDocuments },
) {
  const stock = await c.fixture(["5"]);
  const originalItem = randomUUID();
  const changedItem = randomUUID();
  await c.prisma.warehouseItemExternalLink.createMany({
    data: [originalItem, changedItem].map((externalId) => ({
      sourceSystem,
      externalId,
      itemId: stock.item.id,
      confirmedBy: c.admin.id,
      sourceArticle: stock.item.article,
      sourceName: stock.item.name,
    })),
  });
  const base = {
    ...row.lines[0],
    row_no: 1,
    item_id: originalItem,
    quantity: 1,
  };
  const shared = { ...base, quantity_per_kit: 1 };
  const makeKit = (rowNo, components) => ({
    ...base,
    row_no: rowNo,
    item_id: randomUUID(),
    assembly: {
      id: randomUUID(),
      date: row.date,
      number: String(rowNo),
      components,
    },
  });
  const a = makeKit(3, [shared, { ...shared, item_id: randomUUID() }]);
  const b = makeKit(4, [shared]);
  const document = {
    ...row,
    id: randomUUID(),
    lines: [base, { ...base, row_no: 2 }, a, b],
  };
  const apply = async (version) => {
    useDocuments([version]);
    assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
    return c.prisma.warehouseIssueSheet.findUniqueOrThrow({
      where: { externalId: document.id },
    });
  };
  const sheet = await apply(document);
  const sheetId = String(sheet.id);
  const original = (await c.sheetQueries.lines(sheetId, {})).items.find(
    (line) => line.rowNumber === 1,
  );
  await c.pick(sheetId, original.id, stock.balances[0].storageLocationId, "1");
  const reordered = {
    ...document,
    lines: [base, document.lines[1], { ...b, row_no: 3 }, { ...a, row_no: 4 }],
  };
  assert.equal((await apply(reordered)).sourceWarning, null);
  const changed = {
    ...reordered,
    lines: [
      base,
      { ...reordered.lines[1], item_id: changedItem },
      ...reordered.lines.slice(2),
    ],
  };
  assert.match((await apply(changed)).sourceWarning, /позиции или количества/);
  const moved = {
    ...changed,
    lines: [
      ...changed.lines.slice(0, 2),
      {
        ...reordered.lines[2],
        assembly: { ...b.assembly, components: [shared, shared] },
      },
      {
        ...reordered.lines[3],
        assembly: { ...a.assembly, components: [a.assembly.components[1]] },
      },
    ],
  };
  assert.match((await apply(moved)).sourceWarning, /позиции или количества/);
  const picked = (await c.sheetQueries.lines(sheetId, {})).items.find(
    (line) => line.id === original.id,
  );
  assert.equal(picked.pickedQuantity, "1");
  const regular = (await c.sheetQueries.lines(sheetId, {})).items.find(
    (line) => line.rowNumber === 2,
  );
  await c.pick(sheetId, regular.id, stock.balances[0].storageLocationId, "1");
  const [first, second, kitB, kitA] = moved.lines;
  const intoKit = {
    ...moved,
    lines: [
      first,
      kitB,
      {
        ...kitA,
        assembly: {
          ...kitA.assembly,
          components: [
            ...kitA.assembly.components,
            { ...second, quantity_per_kit: 1 },
          ],
        },
      },
    ],
  };
  assert.equal((await apply(intoKit)).sourceWarning, null);
  const transferred = (await c.sheetQueries.lines(sheetId, {})).items.find(
    (line) => line.id === regular.id,
  );
  assert.ok(transferred.kitLineId);
  assert.equal(transferred.pickedQuantity, "1");
}
