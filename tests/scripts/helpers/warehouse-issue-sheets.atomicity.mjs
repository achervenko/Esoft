import assert from "node:assert/strict";

export async function verifyIssueSheetsAtomicity(context) {
  const {
    prisma,
    actor,
    item,
    assembly,
    create,
    add,
    pick,
    service,
    queries,
    makeService,
    WarehouseIssueSheetTransactions,
  } = context;
  const sheet = await create("Atomicity");
  const line = await add(sheet, "5");
  await service.markReady(sheet.id, actor.id);
  await pick(sheet, line, "4");
  const where = {
    itemId_storageLocationId: {
      itemId: item.id,
      storageLocationId: assembly.id,
    },
  };
  const before = await prisma.auditLog.count();
  const broken = makeService(
    new WarehouseIssueSheetTransactions(prisma, {
      writeFieldChanges: async ({ tx }) => {
        assert.equal(
          (
            await tx.warehouseBalance.findUniqueOrThrow({ where })
          ).quantity.toString(),
          "0",
        );
        assert.equal(
          await tx.warehouseIssue.count({
            where: { issueSheetLineId: BigInt(line.id) },
          }),
          1,
        );
        throw new Error("Finalize audit unavailable");
      },
    }),
  );
  await assert.rejects(
    broken.finalize(sheet.id, actor.id),
    /Finalize audit unavailable/,
  );
  assert.equal(
    (
      await prisma.warehouseBalance.findUniqueOrThrow({ where })
    ).quantity.toString(),
    "4",
  );
  assert.equal(await prisma.auditLog.count(), before);
  assert.equal((await queries.findOne(sheet.id)).status, "IN_PROGRESS");
  const [progress] = (await queries.lines(sheet.id, {})).items;
  assert.equal(progress.issuedQuantity, "0");
  assert.equal(progress.pickedQuantity, "4");
  assert.equal(
    (await service.finalize(sheet.id, actor.id)).status,
    "PROCESSED_WITH_SHORTAGE",
  );
}
