import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { code } from "./warehouse-issue-sheets-test-context.mjs";
import { verifyIssueSheetNotifications } from "./issue-sheet-notifications.integration.mjs";

const require = createRequire(import.meta.url);
const load = (file) => require("../../../backend/dist/src/warehouse/" + file);

export async function verifyInactiveItems(c) {
  const { OneCIssueSheetDocumentService } = load(
    "issue-sheets/one-c-issue-sheet-document.service.js",
  );
  const { OneCIssueSheetMappingService } = load(
    "issue-sheets/one-c-issue-sheet-mapping.service.js",
  );
  const { WarehouseIssueSheetLinesService } = load(
    "issue-sheets/issue-sheets-lines.service.js",
  );
  const { parseOneCIssueSheetDocument } = load(
    "issue-sheets/one-c-issue-sheets.js",
  );
  const { WarehouseCatalogExternalLinksService } = load(
    "catalog/catalog-external-links.service.js",
  );
  const {
    AuditLogService,
  } = require("../../../backend/dist/src/audit/audit-log.service.js");
  const {
    NotificationsService,
  } = require("../../../backend/dist/src/notifications/notifications.service.js");
  const { WarehouseNotificationsService } = load(
    "warehouse-notifications.service.js",
  );
  const notifications = new NotificationsService(c.prisma);
  const warehouseNotifications = new WarehouseNotificationsService(
    notifications,
  );
  const txs = new c.WarehouseIssueSheetTransactions(
    c.prisma,
    new AuditLogService(c.prisma),
  );
  const lines = new WarehouseIssueSheetLinesService(txs);
  const importer = new OneCIssueSheetDocumentService(
    txs,
    lines,
    new OneCIssueSheetMappingService(
      lines,
      new WarehouseCatalogExternalLinksService(),
    ),
    warehouseNotifications,
  );
  const sourceSystem = "ONE_C";
  const [activeId, inactiveId, warehouseId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  await c.prisma.warehouseExternalWarehouse.create({
    data: {
      sourceSystem,
      externalId: warehouseId,
      warehouseId: c.location.warehouseId,
      confirmedBy: c.actor.id,
    },
  });
  await c.prisma.warehouseItemExternalLink.createMany({
    data: [
      [c.item, activeId],
      [c.otherItem, inactiveId],
    ].map(([item, externalId]) => ({
      sourceSystem,
      externalId,
      itemId: item.id,
      confirmedBy: c.actor.id,
      sourceArticle: item.article,
      sourceName: item.name,
    })),
  });
  await c.prisma.warehouseItem.update({
    where: { id: c.otherItem.id },
    data: { isActive: false },
  });
  const date = "2026-11-16T16:43:03";
  const source = (item, itemId, rowNo) => ({
    row_no: rowNo,
    warehouse_id: warehouseId,
    warehouse_name: "Тестовый склад",
    item_id: itemId,
    item_article: item.article,
    item_name: item.name,
    item_unit: item.unit,
    item_type: "Товар",
    quantity: 1,
  });
  const blocked = source(c.otherItem, inactiveId, 2);
  const mismatched = { ...source(c.item, activeId, 4), item_unit: "уп." };
  const document = parseOneCIssueSheetDocument({
    id: randomUUID(),
    status: "POSTED",
    number: "INACTIVE-ITEM",
    date,
    lines: [
      source(c.item, activeId, 1),
      blocked,
      mismatched,
      {
        ...source(c.item, randomUUID(), 3),
        assembly: {
          id: randomUUID(),
          number: "ASSEMBLY-INACTIVE",
          date,
          components: [
            { ...blocked, quantity_per_kit: 1 },
            { ...mismatched, quantity_per_kit: 1 },
          ],
        },
      },
    ],
  });
  const sheet = await importer.importDocument(
    document,
    sourceSystem,
    c.actor.id,
  );
  const { items } = await c.queries.lines(sheet.id, {});
  const blockedLines = items.filter(
    (line) => line.sourceArticle === c.otherItem.article,
  );
  assert.equal(blockedLines.length, 2);
  const listed = await c.queries.list({ search: "INACTIVE-ITEM" });
  assert.equal(
    listed.items.find((row) => row.id === sheet.id).unmappedLineCount,
    4,
  );
  for (const line of blockedLines) {
    assert.equal(line.matchingStatus, "UNMATCHED");
    assert.equal(line.itemId, null);
    assert.match(line.error, /Номенклатура отключена/);
    await assert.rejects(
      c.pick(sheet, line, "1"),
      code("WAREHOUSE_ISSUE_SHEET_NOT_READY"),
    );
  }
  const unitRows = items.filter(
    (line) => line.unitSnapshot === "уп." && line.sourceAssembly === null,
  );
  assert.equal(unitRows.length, 2);
  for (const row of unitRows) {
    assert.equal(row.matchingStatus, "UNMATCHED");
    assert.match(row.error, /Единица измерения отличается/);
    await assert.rejects(
      c.pick(sheet, row, "1"),
      code("WAREHOUSE_ISSUE_SHEET_NOT_READY"),
    );
  }
  const ready = items.find((line) => line.itemId === String(c.item.id));
  assert.equal(ready.matchingStatus, "MATCHED");
  await c.prisma.warehouseItem.update({
    where: { id: c.item.id },
    data: { isActive: false },
  });
  const unavailable = (await c.queries.lines(sheet.id, {})).items.find(
    (line) => line.id === ready.id,
  );
  assert.equal(unavailable.itemIssue, "INACTIVE");
  assert.ok((await c.queries.findOne(sheet.id)).itemAvailabilityRevision);
  await assert.rejects(
    c.pick(sheet, ready, "1"),
    code("WAREHOUSE_ISSUE_SHEET_ITEM_UNAVAILABLE"),
  );
  await c.prisma.warehouseItem.update({
    where: { id: c.item.id },
    data: { isActive: true },
  });
  await c.pick(sheet, ready, "1");
  const line = blockedLines.find((entry) => entry.kitLineId === null);
  const matched = await c.service.updateLine(
    sheet.id,
    line.id,
    {
      itemId: String(c.item.id),
      matchingStatus: "MATCHED",
      error: null,
    },
    c.actor.id,
  );
  await c.pick(sheet, matched, "1");
  const link = await c.prisma.warehouseItemExternalLink.findFirstOrThrow({
    where: { sourceSystem, externalId: inactiveId },
  });
  assert.equal(link.itemId, c.otherItem.id);

  const manual = await c.prisma.warehouseItem.create({
    data: { article: randomUUID(), name: "Ручной выбор", unit: c.item.unit },
  });
  const manualSource = source(c.item, activeId, 1);
  const manualDocument = parseOneCIssueSheetDocument({
    id: randomUUID(),
    status: "POSTED",
    number: "MANUAL-INACTIVE",
    date,
    lines: [
      manualSource,
      {
        ...source(c.item, randomUUID(), 2),
        assembly: {
          id: randomUUID(),
          number: "MANUAL-KIT",
          date,
          components: [{ ...manualSource, quantity_per_kit: 1 }],
        },
      },
    ],
  });
  const importRevision = (number) =>
    importer.importDocument(
      { ...manualDocument, number },
      sourceSystem,
      c.actor.id,
    );
  const manualSheet = await importRevision(manualDocument.number);
  const workingLines = async () =>
    (await c.queries.lines(manualSheet.id, {})).items.filter(
      (row) => row.sourceAssembly === null,
    );
  const match = (row, item) =>
    c.service.updateLine(
      manualSheet.id,
      row.id,
      {
        itemId: String(item.id),
        matchingStatus: "MATCHED",
        error: null,
      },
      c.actor.id,
    );
  for (const row of await workingLines()) await match(row, manual);
  await c.prisma.warehouseItem.update({
    where: { id: manual.id },
    data: { isActive: false },
  });

  for (const number of [
    "MANUAL-INACTIVE-2",
    "MANUAL-INACTIVE-3",
    "MANUAL-INACTIVE-4",
  ]) {
    if (number.endsWith("-4"))
      await c.prisma.warehouseItem.update({
        where: { id: manual.id },
        data: { isActive: true },
      });
    await importRevision(number);
    const working = await workingLines();
    assert.equal(working.length, 2);
    for (const row of working) {
      assert.equal(row.itemId, String(manual.id));
      assert.equal(row.matchingStatus, "UNMATCHED");
      assert.match(row.error, /Номенклатура отключена/);
      const stored = await c.prisma.warehouseIssueSheetLine.findUniqueOrThrow({
        where: { id: BigInt(row.id) },
      });
      assert.equal(stored.manualItemMatch, true);
      await assert.rejects(
        c.pick(manualSheet, row, "1"),
        code("WAREHOUSE_ISSUE_SHEET_NOT_READY"),
      );
    }
  }
  for (const row of await workingLines()) await match(row, c.item);
  await importRevision("MANUAL-INACTIVE-5");
  for (const row of await workingLines()) {
    assert.equal(row.itemId, String(c.item.id));
    assert.equal(row.matchingStatus, "MATCHED");
    assert.equal(row.error, null);
  }
  await verifyIssueSheetNotifications(
    c,
    txs,
    importer,
    notifications,
    warehouseNotifications,
    document,
  );
}
