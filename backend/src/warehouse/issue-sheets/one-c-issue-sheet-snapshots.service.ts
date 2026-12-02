import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { WarehouseIssueSheetTransactions } from './issue-sheets-transaction.service';
import type {
  parseOneCIssueSheetDocument,
  parseOneCIssueSheetPage,
} from './one-c-issue-sheets';

function payloadHash(payload: Prisma.InputJsonValue | null) {
  return createHash('sha256')
    .update(
      JSON.stringify(payload, (_key, value: unknown) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) =>
                a < b ? -1 : a > b ? 1 : 0,
              ),
            )
          : value,
      ),
    )
    .digest('hex');
}

@Injectable()
export class OneCIssueSheetSnapshotsService {
  constructor(private readonly transactions: WarehouseIssueSheetTransactions) {}

  async archive(
    documents: ReturnType<typeof parseOneCIssueSheetPage>['documents'],
    sourceSystem: string,
    actor: string,
    signal?: AbortSignal,
    assertCurrent?: () => Promise<void>,
  ) {
    const received = documents.map((entry) => ({
      ...entry,
      hash: payloadHash(entry.raw),
    }));
    for (let offset = 0; offset < received.length; offset += 50) {
      signal?.throwIfAborted();
      await assertCurrent?.();
      signal?.throwIfAborted();
      await this.transactions.run(
        actor,
        (tx) =>
          tx.warehouseIssueSheetSourceSnapshot.createMany({
            data: received.slice(offset, offset + 50).map((entry) => ({
              sourceSystem,
              externalId: entry.externalId,
              payloadHash: entry.hash,
              payload: entry.raw ?? Prisma.JsonNull,
            })),
            skipDuplicates: true,
          }),
        sourceSystem,
      );
    }
    return received;
  }

  async recordResult(
    sourceSystem: string,
    actor: string,
    hash: string,
    normalized: ReturnType<typeof parseOneCIssueSheetDocument> | undefined,
    errorCode: string | null,
  ) {
    const where = {
      sourceSystem_payloadHash: { sourceSystem, payloadHash: hash },
    };
    await this.transactions.run(
      actor,
      (tx) =>
        tx.warehouseIssueSheetSourceSnapshot.update({
          where,
          data: { document: normalized, errorCode },
        }),
      sourceSystem,
    );
  }
}
