import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createReservationFixture } from "./warehouse-reservation-fixture.mjs";
import { code } from "./warehouse-issue-sheets-test-context.mjs";
import { sourceDocument } from "./issue-sheets.fixture.mjs";

const require = createRequire(import.meta.url);

export async function verifyIssueSheetNotifications(
  c,
  txs,
  importer,
  notifications,
  warehouseNotifications,
  base,
) {
  const {
    WarehouseIssueSheetConflictService,
  } = require("../../../backend/dist/src/warehouse/issue-sheets/issue-sheets-source-conflict.service.js");
  const { first } = await createReservationFixture(c);
  const document = {
    ...base,
    id: randomUUID(),
    number: "NOTIFY-1",
    lines: [
      {
        ...base.lines[0],
        orderId: first.externalId,
        orderNumber: first.number,
      },
    ],
  };
  const apply = (revision) =>
    importer.importDocument(revision, "ONE_C", c.actor.id);
  const original = await apply(document);
  const early = await apply({
    ...document,
    id: randomUUID(),
    number: "NOTIFY-EARLY",
  });
  const relatedInList = async (id) =>
    (await c.queries.list({ search: "NOTIFY-" })).items.find(
      (sheet) => sheet.id === id,
    ).relatedPickedSheet;
  assert.equal((await c.queries.findOne(early.id)).relatedPickedSheet, null);
  assert.equal(await relatedInList(early.id), null);
  const [line] = (await c.queries.lines(original.id, {})).items;
  const pick = await c.pick(original, line, "1");
  assert.equal(
    (await c.queries.findOne(early.id)).relatedPickedSheet.id,
    original.id,
  );
  assert.equal((await relatedInList(early.id)).id, original.id);
  const second = await apply({
    ...document,
    id: randomUUID(),
    number: "NOTIFY-2",
  });
  assert.equal(
    (await c.queries.findOne(second.id)).relatedPickedSheet.id,
    original.id,
  );
  assert.equal(
    await c.prisma.notification.count({
      where: { eventKey: `warehouse.issue-sheet.already-picked:${second.id}` },
    }),
    1,
  );
  const key = `warehouse.issue-sheet.conflict:${original.id}`;
  const notices = () =>
    c.prisma.notification.findMany({ where: { actionKey: key } });
  const cancellation = { ...document, status: "CANCELED", lines: [] };
  const conflictCode = code("WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT");
  await assert.rejects(apply(cancellation), conflictCode);
  const [firstNotice] = await notices();
  await notifications.markRead(c.actor.id, firstNotice.id);
  const before = await notifications.feedRevision(c.actor.id);
  await assert.rejects(apply(cancellation), conflictCode);
  assert.equal(await notifications.feedRevision(c.actor.id), before);
  const current = { ...cancellation, number: "NOTIFY-UPDATED" };
  await assert.rejects(apply(current), conflictCode);
  assert.notEqual(await notifications.feedRevision(c.actor.id), before);
  assert.deepEqual(
    (await notices()).map((row) => row.id),
    [firstNotice.id],
  );
  const service = new WarehouseIssueSheetConflictService(
    txs,
    importer,
    warehouseNotifications,
  );
  const opened = await service.open(original.id, c.actor.id);
  await service.resolve(
    original.id,
    c.actor.id,
    opened.revision,
    "KEEP",
    "Сохраняем собранное",
  );
  assert.ok((await notices())[0].resolvedAt);
  await c.prisma.warehouseIssueSheet.update({
    where: { id: BigInt(second.id) },
    data: {
      sourceWarning: "По этому заказу товар уже отобран в другом листе сборки.",
    },
  });
  await c.returns.returnToShelf(
    original.id,
    line.id,
    {
      toLocationId: String(c.location.id),
      requestKey: randomUUID(),
      allocations: [{ allocationId: pick.allocationIds[0], quantity: "1" }],
    },
    c.actor.id,
  );
  const afterReturn = await c.queries.findOne(second.id);
  assert.equal(afterReturn.sourceWarning, null);
  assert.equal(afterReturn.relatedPickedSheet, null);
  assert.equal(await relatedInList(second.id), null);
  assert.equal(await relatedInList(early.id), null);
  await verifyBatch(c, txs, importer, document, warehouseNotifications);
}

async function verifyBatch(
  c,
  txs,
  documentService,
  document,
  warehouseNotifications,
) {
  const {
    OneCIssueSheetImportService,
  } = require("../../../backend/dist/src/warehouse/issue-sheets/one-c-issue-sheet-import.service.js");
  const {
    OneCIssueSheetSnapshotsService,
  } = require("../../../backend/dist/src/warehouse/issue-sheets/one-c-issue-sheet-snapshots.service.js");
  const snapshots = new OneCIssueSheetSnapshotsService(txs);
  const importer = new OneCIssueSheetImportService(snapshots, documentService);
  const where = { type: "warehouse.issue-sheet.created" };
  const before = await c.prisma.notification.count({ where });
  const recordResult = snapshots.recordResult.bind(snapshots);
  snapshots.recordResult = async (...args) => {
    await recordResult(...args);
    assert.equal(await c.prisma.notification.count({ where }), before);
  };
  const raw = sourceDocument(document);
  const created = (name) => ({ ...raw, id: randomUUID(), number: name });
  const period = {
    dateFrom: "2026-11-16T00:00:00",
    dateTo: "2026-11-16T23:59:59",
  };
  const client = (data) => ({
    getJson: async () => ({ Start_number: 1, Total_number: data.length, data }),
  });
  const outcome = await importer.importPeriod(
    client([
      created("Приход листа 1"),
      raw,
      { ...created("Неверный лист"), lines: null },
      created("Приход листа 2"),
    ]),
    "ONE_C",
    c.actor.id,
    period,
  );
  assert.equal(outcome.outcome, "PARTIAL_FAILURE");
  assert.equal(await c.prisma.notification.count({ where }), before + 1);
  assert.equal(
    await c.prisma.notification.count({
      where: { ...where, body: "Получено листов сборки: 2" },
    }),
    1,
  );

  const abort = new AbortController();
  snapshots.recordResult = async (...args) => {
    await recordResult(...args);
    assert.equal(await c.prisma.notification.count({ where }), before + 1);
    abort.abort();
  };
  await assert.rejects(
    importer.importPeriod(
      client([created("Сохранён до отмены"), created("Пропущен после отмены")]),
      "ONE_C",
      c.actor.id,
      period,
      abort.signal,
    ),
    { name: "AbortError" },
  );
  assert.equal(await c.prisma.notification.count({ where }), before + 2);
  assert.equal(
    await c.prisma.notification.count({
      where: { ...where, body: "Получен лист сборки №Сохранён до отмены" },
    }),
    1,
  );
  assert.equal(
    await c.prisma.warehouseIssueSheet.count({
      where: { name: "Пропущен после отмены" },
    }),
    0,
  );

  snapshots.recordResult = recordResult;
  const publish = warehouseNotifications.issueSheetsArrived;
  warehouseNotifications.issueSheetsArrived = async (...args) => {
    await publish.apply(warehouseNotifications, args);
    throw new Error("Сбой записи сводки");
  };
  const recoverable = created("Лист для восстановления сводки");
  try {
    await importer.importPeriod(
      client([recoverable]),
      "ONE_C",
      c.actor.id,
      period,
    );
  } finally {
    warehouseNotifications.issueSheetsArrived = publish;
  }
  const saved = await c.prisma.warehouseIssueSheet.findUniqueOrThrow({
    where: { externalId: recoverable.id },
  });
  assert.equal(saved.pendingArrivalSource, "ONE_C");
  assert.equal(await c.prisma.notification.count({ where }), before + 2);

  const {
    WarehouseNotificationsReconciler,
  } = require("../../../backend/dist/src/warehouse/warehouse-notifications-reconciler.js");
  const source = await c.prisma.integrationSource.upsert({
    where: { code: "ONE_C" },
    update: {},
    create: {
      id: randomUUID(),
      code: "ONE_C",
      name: "Источник проверки сводок",
      systemType: "ONE_C",
      baseUrl: "http://localhost/hs/docs/",
      authorizationEncrypted: "",
      actorUserId: c.actor.id,
    },
  });
  const identity = { sourceId: source.id, flowCode: "warehouse.issue-sheets" };
  await c.prisma.integrationFlow.upsert({
    where: { sourceId_flowCode: identity },
    update: { isActive: false },
    create: { ...identity, isActive: false, configVersion: 1, config: {} },
  });
  const running = {
    periodFrom: new Date(period.dateFrom),
    periodTo: new Date(period.dateTo),
    lastOutcome: "RUNNING",
    lastStartedAt: new Date(),
    attempt: 1,
    configurationHash: "fixture",
  };
  await c.prisma.warehouseInvoiceSyncState.upsert({
    where: { sourceId_flowCode: identity },
    update: running,
    create: { ...identity, ...running },
  });
  const reconciler = new WarehouseNotificationsReconciler(
    c.prisma,
    warehouseNotifications,
  );
  await reconciler.reconcile();
  assert.equal(await c.prisma.notification.count({ where }), before + 2);
  await c.prisma.warehouseInvoiceSyncState.update({
    where: { sourceId_flowCode: identity },
    data: { lastStartedAt: new Date(Date.now() - 300_000) },
  });
  await Promise.all([reconciler.reconcile(), reconciler.reconcile()]);
  assert.equal(
    (
      await c.prisma.warehouseIssueSheet.findUniqueOrThrow({
        where: { id: saved.id },
      })
    ).pendingArrivalSource,
    null,
  );
  await importer.importPeriod(
    client([recoverable]),
    "ONE_C",
    c.actor.id,
    period,
  );
  assert.equal(await c.prisma.notification.count({ where }), before + 3);
  assert.equal(
    await c.prisma.notification.count({
      where: {
        ...where,
        body: "Получен лист сборки №Лист для восстановления сводки",
      },
    }),
    1,
  );
}
