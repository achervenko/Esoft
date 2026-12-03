import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { summary } from "./issue-sheets.fixture.mjs";

const require = createRequire(import.meta.url);

export async function verifySync(c, sourceCode, document, row, simulator) {
  const {
    IntegrationRegistry,
  } = require("../../../backend/dist/src/integrations/integration-registry.js");
  const {
    OneCIssueSheetFlow,
  } = require("../../../backend/dist/src/warehouse/issue-sheets/one-c-issue-sheet-flow.js");
  const {
    listIntegrationRuns,
  } = require("../../../backend/dist/src/integrations/integration-runs.js");
  const {
    ensureIntegrationActor,
  } = require("../../../backend/dist/src/auth/system-actors.js");
  const {
    IntegrationFlowsService,
  } = require("../../../backend/dist/src/integrations/integration-flows.service.js");
  const {
    client,
    windows,
    requestArrived,
    resumeResponse,
    baseUrl,
    useDocuments,
  } = simulator;
  const registry = new IntegrationRegistry();
  registry.registerAdapter({
    systemType: "ONE_C",
    createHttpClient: () => client,
  });
  const flow = new OneCIssueSheetFlow(registry, c.prisma, c.sheetImport);
  flow.onModuleInit();
  const source = await c.prisma.integrationSource.update({
    where: { code: sourceCode },
    data: {
      isActive: true,
      baseUrl,
    },
  });
  await c.prisma.$transaction(async (tx) => {
    const actorUserId = await ensureIntegrationActor(
      tx,
      source.id,
      source.name,
    );
    await tx.integrationSource.update({
      where: { id: source.id },
      data: { actorUserId },
    });
  });
  await new IntegrationFlowsService(c.prisma, registry, c.audit).configureFlow(
    source.code,
    flow.flowCode,
    {
      configVersion: 1,
      config: { enabled: true, initialFrom: "2026-11-23T07:00:00+03:00" },
      isActive: true,
    },
    c.admin.id,
  );
  const signal = new AbortController().signal;
  const key = { sourceId: source.id, flowCode: flow.flowCode };
  const state = () =>
    c.prisma.warehouseInvoiceSyncState.findUniqueOrThrow({
      where: { sourceId_flowCode: key },
    });
  const activeRun = flow.runScheduled(source.id, signal);
  try {
    await Promise.race([
      requestArrived.promise,
      activeRun.then(() => assert.fail("Expected the request to remain open")),
    ]);
    assert.equal(
      await c.prisma.warehouseInvoiceSyncRun.count({
        where: {
          sourceId: source.id,
          flowCode: flow.flowCode,
          outcome: "RUNNING",
        },
      }),
      1,
    );
    assert.equal(await flow.runScheduled(source.id, signal), undefined);
  } finally {
    resumeResponse.resolve();
    await activeRun;
  }
  const run = async () =>
    flow.runScheduled(
      source.id,
      signal,
      (await state()).nextAttemptAt ?? new Date(),
    );
  const summary = ({ outcome, received, processed, skipped, errors }) => [
    outcome,
    received,
    processed,
    skipped,
    errors,
  ];
  assert.deepEqual(summary(await activeRun), ["SUCCESS", 1, 1, 0, 0]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 1, 1, 0, 0]);
  assert.deepEqual(windows.slice(0, 2), [
    ["2026-11-23T07:00:00", "2026-11-23T08:00:00"],
    ["2026-11-23T07:45:00", "2026-11-23T08:45:00"],
  ]);
  const lastSuccess = (await state()).syncedThrough;
  const sheets = await c.prisma.warehouseIssueSheet.findMany({
    where: { externalId: document.id },
  });
  assert.equal(sheets.length, 1);
  const last = await c.prisma.warehouseInvoiceSyncRun.findFirstOrThrow({
    where: { sourceId: source.id, flowCode: flow.flowCode },
    orderBy: { id: "desc" },
  });
  const day = new Date(+last.startedAt + 3 * 3600000)
    .toISOString()
    .slice(0, 10);
  const runs = await listIntegrationRuns(
    c.prisma,
    { from: day, to: day, source: sourceCode, flow: flow.flowCode },
    (kind) => Boolean(registry.findFlow(kind)),
  );
  assert.equal(runs.total, 2);
  assert.ok(
    runs.items.every(
      (run) => run.flowCode === flow.flowCode && run.outcome === "SUCCESS",
    ),
  );
  const other = { ...row, id: randomUUID(), number: "000000177" };
  const rejected = { ...row, id: randomUUID(), status: "NOT_POSTED" };
  useDocuments([row, rejected, other]);
  for (let i = 0; i < 2; i++) {
    const partial = await run();
    assert.deepEqual(summary(partial), ["PARTIAL_FAILURE", 3, 2, 0, 1]);
    assert.deepEqual((await state()).syncedThrough, lastSuccess);
    assert.equal(
      await c.prisma.warehouseIssueSheet.count({
        where: { externalId: { in: [row.id, other.id, rejected.id] } },
      }),
      2,
    );
    const [journal] = (
      await listIntegrationRuns(
        c.prisma,
        { from: day, to: day, source: sourceCode, flow: flow.flowCode },
        (kind) => Boolean(registry.findFlow(kind)),
      )
    ).items;
    assert.equal(journal.outcome, "PARTIAL_FAILURE");
    assert.equal(journal.errorCode, "WAREHOUSE_ISSUE_SHEET_SOURCE_STATE");
    assert.deepEqual(summary(journal), summary(partial));
  }
  assert.deepEqual(windows[2], windows[3]);
  useDocuments([rejected]);
  assert.deepEqual(summary(await run()), ["FAILED", 1, 0, 0, 1]);
  const unmapped = {
    ...row,
    id: randomUUID(),
    lines: row.lines.map((line) => ({ ...line, warehouse_id: randomUUID() })),
  };
  useDocuments([unmapped]);
  const skipped = await run();
  assert.deepEqual(summary(skipped), ["SUCCESS", 1, 0, 1, 0]);
  assert.equal(skipped.errorCode, null);
  assert.ok(+(await state()).syncedThrough > +lastSuccess);
  assert.equal(
    await c.prisma.warehouseIssueSheet.count({
      where: { externalId: unmapped.id },
    }),
    0,
  );
  useDocuments([]);
  assert.deepEqual(summary(await run()), ["SUCCESS", 0, 0, 0, 0]);
  const saved = await state();
  const interruptedAt = new Date(Date.now() - 300_000);
  const interrupted = await c.prisma.warehouseInvoiceSyncRun.create({
    data: {
      ...key,
      startedAt: interruptedAt,
      periodFrom: saved.periodFrom,
      periodTo: saved.periodTo,
      outcome: "RUNNING",
      attempt: 1,
      configurationHash: saved.configurationHash,
    },
  });
  await c.prisma.warehouseInvoiceSyncState.update({
    where: { sourceId_flowCode: key },
    data: {
      lastOutcome: "RUNNING",
      lastStartedAt: interruptedAt,
      lastFinishedAt: null,
      ownerToken: randomUUID(),
    },
  });
  const restarted = new OneCIssueSheetFlow(registry, c.prisma, c.sheetImport);
  assert.deepEqual(summary(await restarted.runScheduled(source.id, signal)), [
    "SUCCESS",
    0,
    0,
    0,
    0,
  ]);
  assert.equal(
    (
      await c.prisma.warehouseInvoiceSyncRun.findUniqueOrThrow({
        where: { id: interrupted.id },
      })
    ).outcome,
    "INTERRUPTED",
  );
  return { run, other, sheetId: String(sheets[0].id) };
}
