import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { stockError } from '../stock/stock.errors';
import { sheetConflict } from './issue-sheets.model';
import type { WarehouseIssueSheetTransactions } from './issue-sheets-transaction.service';

export function runSheetOperation(
  transactions: WarehouseIssueSheetTransactions,
  actor: string,
  action: 'PICK' | 'RETURN' | 'CREDIT',
  key: unknown,
  identity: readonly unknown[],
  execute: (tx: Prisma.TransactionClient) => Promise<Prisma.InputJsonObject>,
) {
  if (
    typeof key !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      key,
    )
  )
    stockError(
      400,
      `WAREHOUSE_ISSUE_SHEET_${action}_KEY_INVALID`,
      'Укажите UUID операции.',
    );
  const requestKey = key.toLowerCase();
  const requestHash = createHash('sha256')
    .update(JSON.stringify([action, ...identity]))
    .digest('hex');
  return transactions.run(actor, async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['warehouse:sheet-operation', actor, requestKey])}, 0))`;
    const previous = await tx.warehouseIssueSheetOperation.findUnique({
      where: { actorUserId_requestKey: { actorUserId: actor, requestKey } },
    });
    if (previous) {
      if (previous.requestHash !== requestHash)
        sheetConflict(
          `WAREHOUSE_ISSUE_SHEET_${action}_REQUEST_CONFLICT`,
          'Ключ уже использован для другой операции.',
        );
      return previous.response;
    }
    const result = await execute(tx);
    const operation = await tx.warehouseIssueSheetOperation.create({
      data: {
        actorUserId: actor,
        requestKey,
        requestHash,
        action,
        response: result,
      },
    });
    const response = { ...result, operationId: String(operation.id) };
    await tx.warehouseIssueSheetOperation.update({
      where: { id: operation.id },
      data: { response },
    });
    return response;
  });
}

// On error the caller rolls back, which clears the transaction-local setting.
export async function withAssemblyStock(
  tx: Prisma.TransactionClient,
  move: () => Promise<void>,
) {
  await tx.$queryRaw`SELECT set_config('esoft.assembly_operation', 'on', true)`;
  await move();
  await tx.$queryRaw`SELECT set_config('esoft.assembly_operation', 'off', true)`;
}

export async function issuedForLine(
  tx: Prisma.TransactionClient,
  lineId: bigint,
) {
  return (
    (
      await tx.warehouseIssuePosition.aggregate({
        where: { issue: { issueSheetLineId: lineId } },
        _sum: { quantity: true },
      })
    )._sum.quantity ?? 0
  );
}
