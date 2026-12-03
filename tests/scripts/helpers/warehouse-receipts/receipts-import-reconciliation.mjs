import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createReservationFixture } from "../warehouse-reservation-fixture.mjs";
import { code } from "../warehouse-receipts-test-helpers.mjs";

export async function receiptsImportReconciliation(c, t) {
  await t.test(
    "invoice reconciliation requires historical coverage of the same order",
    async () => {
      const { first, second } = await createReservationFixture({
        ...c,
        actor: c.admin,
      });
      const source = c.source();
      source.lines[0].order.id = first.externalId;
      const imported = await c.mapped(source);
      const operationId = `invoice:${source.id}:${randomUUID()}`;
      await c.prisma.warehouseReceipt.update({
        where: { id: BigInt(imported.id) },
        data: { sourceOperationId: operationId },
      });
      await c.prisma.warehouseInvoiceSnapshot.create({
        data: {
          sourceId: first.sourceId,
          invoiceId: source.id,
          observedAt: new Date(),
          receivedAt: new Date(),
          payloadHash: "0".repeat(64),
          version: 1n,
          payload: source,
          result: {
            outcome: "PROCESSED",
            groups: [{ operationId, status: "IMPORTED" }],
          },
        },
      });
      const receive = async (orderId) => {
        const manual = await c.manual("4", {
          lines: [
            {
              itemId: String(c.item.id),
              quantity: "4",
              ...(orderId ? { orderId } : {}),
            },
          ],
        });
        await c.place(manual, "2");
        await c.place(manual, "2");
        return manual;
      };
      const reconcile = (manual) =>
        c.reconciliation.reconcile(
          imported.id,
          {
            manualReceiptId: manual.id,
            lines: [
              {
                manualLineId: manual.lines[0].id,
                receiptLineId: imported.lines[0].id,
              },
            ],
          },
          c.keeper.id,
        );
      const matching = await receive(first.id);
      for (const manual of [await receive(second.id), await receive(null)])
        await assert.rejects(
          reconcile(manual),
          code("WAREHOUSE_RECEIPT_RECONCILIATION_INVALID"),
        );
      const stockBefore = await c.quantity();
      const reservations = () =>
        c.prisma.warehouseReservation.findMany({
          where: { itemId: c.item.id },
          include: { allocations: true },
          orderBy: { id: "asc" },
        });
      const reservedBefore = await reservations();
      assert.ok(
        reservedBefore.some(
          (row) => row.orderId === first.id && row.quantity.toString() === "4",
        ),
      );
      await reconcile(matching);
      await reconcile(matching);
      assert.equal(await c.quantity(), stockBefore);
      assert.deepEqual(await reservations(), reservedBefore);
      const actual = await c.receipts.findOne(imported.id);
      assert.equal(actual.lines[0].placed, "4");
      assert.equal(actual.lines[0].remaining, "6");
    },
  );
  await t.test(
    "manual-first reconciliation never adds stock again",
    async () => {
      const manual = await c.manual("4");
      await c.place(manual, "4");
      let imported = await c.mapped();
      const before = await c.quantity(),
        payload = {
          manualReceiptId: manual.id,
          lines: [
            {
              manualLineId: manual.lines[0].id,
              receiptLineId: imported.lines[0].id,
            },
          ],
        };
      await c.reconciliation.reconcile(imported.id, payload, c.keeper.id);
      await c.reconciliation.reconcile(imported.id, payload, c.keeper.id);
      assert.equal(await c.quantity(), before);
      imported = await c.receipts.findOne(imported.id);
      assert.equal(imported.lines[0].placed, "4");
      assert.equal(imported.placedQuantity, "4");
      const summary = (
        await c.queries.list({ warehouseId: String(c.warehouse.id) })
      ).items.find((row) => row.id === imported.id);
      assert.equal(summary.totalQuantity, "10");
      assert.equal(summary.placedQuantity, "4");

      assert.equal(imported.lines[0].remaining, "6");
      await c.place(imported, "6");
      assert.equal((await c.receipts.findOne(imported.id)).status, "PLACED");
    },
  );
}
