import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const load = (path) => require("../../../backend/dist/src/" + path);
export const code = (expected) => (error) => {
  assert.equal(error.response?.code, expected);
  return true;
};

export async function createIssueSheetsTestContext(prisma) {
  const namespace = "sheets-" + randomUUID();
  const { WarehouseIssueSheetsService } = load(
    "warehouse/issue-sheets/issue-sheets.service.js",
  );
  const { WarehouseIssueSheetsQueryService } = load(
    "warehouse/issue-sheets/issue-sheets-query.service.js",
  );
  const { WarehouseIssueSheetTransactions } = load(
    "warehouse/issue-sheets/issue-sheets-transaction.service.js",
  );
  const { WarehouseStockService } = load("warehouse/stock/stock.service.js");
  const { WarehouseStockQueryService } = load(
    "warehouse/stock/stock-query.service.js",
  );
  const { AuditLogService } = load("audit/audit-log.service.js");
  const { captureIssueHeader, captureIssuePosition, issueHistorySearch } = load(
    "warehouse/issues/issues-history.js",
  );
  const { balanceSelect } = load("warehouse/stock/stock.types.js");
  const { WarehouseIssuesQueryService } = load(
    "warehouse/issues/issues-query.service.js",
  );
  const issueQueries = new WarehouseIssuesQueryService(prisma);
  const audit = new AuditLogService(prisma);
  const transactions = new WarehouseIssueSheetTransactions(prisma, audit);
  const { WarehouseIssueSheetLinesService } = load(
    "warehouse/issue-sheets/issue-sheets-lines.service.js",
  );
  const { WarehouseIssueSheetLifecycleService } = load(
    "warehouse/issue-sheets/issue-sheets-lifecycle.service.js",
  );
  const { WarehouseIssueSheetExecutionService } = load(
    "warehouse/issue-sheets/issue-sheets-execution.service.js",
  );
  const stock = new WarehouseStockService(
    new WarehouseStockQueryService(prisma),
    audit,
  );
  const { WarehouseIssueSheetPickingService } = load(
    "warehouse/issue-sheets/issue-sheets-picking.service.js",
  );
  const { WarehouseReservationManager } = load(
    "warehouse/reservations/reservation-manager.service.js",
  );
  const { WarehouseIssueSheetReturnService } = load(
    "warehouse/issue-sheets/issue-sheets-return.service.js",
  );
  const reservations = new WarehouseReservationManager(audit, stock);
  const picking = new WarehouseIssueSheetPickingService(
    transactions,
    stock,
    reservations,
  );
  const makeService = (txs) => {
    const lines = new WarehouseIssueSheetLinesService(txs);
    return new WarehouseIssueSheetsService(
      lines,
      new WarehouseIssueSheetLifecycleService(
        txs,
        lines,
        new WarehouseIssueSheetExecutionService(audit, stock),
      ),
    );
  };
  const service = makeService(transactions);
  const queries = new WarehouseIssueSheetsQueryService(prisma);
  const actor = await prisma.user.create({
    data: {
      id: `${namespace}-keeper`,
      name: "Keeper",
      email: `${namespace}-keeper@test.invalid`,
      role: "storekeeper",
    },
  });
  const unauthorized = await prisma.user.create({
    data: {
      id: `${namespace}-denied`,
      name: "Denied",
      email: `${namespace}-denied@test.invalid`,
      role: "accounting_specialist",
    },
  });
  const item = await prisma.warehouseItem.create({
    data: { article: `${namespace}-1`, name: "Ботинки", unit: "пар" },
  });
  const otherItem = await prisma.warehouseItem.create({
    data: { article: `${namespace}-2`, name: "Каски", unit: "шт" },
  });
  const location = await prisma.warehouseStorageLocation.create({
    data: {
      warehouse: {
        connectOrCreate: {
          where: { name: namespace },
          create: { name: namespace },
        },
      },

      name: "Полка",
    },
  });
  const balance = await prisma.warehouseBalance.create({
    data: { itemId: item.id, storageLocationId: location.id, quantity: "100" },
  });
  const create = (name = "Лист") =>
    service.create(
      {
        warehouseId: String(location.warehouseId),
        name,
        sourceFileName: "source.xlsx",
        sourceFileHash: "a".repeat(64),
      },
      actor.id,
    );
  const add = (sheet, quantity = "20", extra = {}) =>
    service.addLine(
      sheet.id,
      {
        itemId: String(item.id),
        quantity,
        matchingStatus: "MATCHED",
        rowNumber: 1,
        sourceArticle: "Original",
        ...extra,
      },
      actor.id,
    );
  const assembly = await prisma.warehouseStorageLocation.create({
    data: {
      name: "Assembly",
      purpose: "ASSEMBLY",
      warehouseId: location.warehouseId,
    },
  });
  const pick = (sheet, line, quantity, actorId = actor.id) =>
    picking.pick(
      sheet.id,
      line.id,
      {
        requestKey: randomUUID(),
        itemId: line.itemId ?? String(item.id),
        fromLocationId: String(location.id),
        quantity,
      },
      actorId,
    );
  const seedHistoricalIssue = (line, quantity) =>
    prisma.$transaction(async (tx) => {
      await stock.issueStock(
        { tx, actorUserId: actor.id },
        String(item.id),
        String(location.id),
        quantity,
      );
      const savedBalance = await tx.warehouseBalance.findUniqueOrThrow({
        where: { id: balance.id },
        select: balanceSelect,
      });
      const snapshot = await captureIssueHeader(tx, actor.id, BigInt(line.id), {
        warehouseId: location.warehouseId,
      });
      const positionSnapshot = captureIssuePosition({ balance: savedBalance });
      await tx.warehouseIssue.create({
        data: {
          warehouseId: location.warehouseId,
          type: "ISSUE_SHEET",
          issuedByUserId: actor.id,
          issueSheetLineId: BigInt(line.id),
          snapshot,
          searchText: issueHistorySearch(snapshot, [positionSnapshot], null),
          positions: {
            create: {
              snapshot: positionSnapshot,
              balanceId: balance.id,
              quantity,
            },
          },
        },
      });
    });
  const stockQuantity = async () =>
    (
      await prisma.warehouseBalance.findUniqueOrThrow({
        where: { id: balance.id },
      })
    ).quantity.toString();

  return {
    prisma,
    service,
    queries,
    issueQueries,
    actor,
    unauthorized,
    item,
    otherItem,
    location,
    balance,
    create,
    add,
    assembly,
    pick,
    picking,
    returns: new WarehouseIssueSheetReturnService(
      transactions,
      stock,
      reservations,
    ),
    seedHistoricalIssue,
    stockQuantity,
    makeService,
    WarehouseIssueSheetTransactions,
  };
}
