import { Prisma, type WarehouseIssueSheetLine } from '@prisma/client';
import type { ImportRow } from './one-c-issue-sheet-mapping.service';

type Group = {
  row: ImportRow;
  components: ImportRow[];
  previousRows: Map<number, bigint>;
};
type CurrentLine = WarehouseIssueSheetLine & {
  assemblyAllocations: { quantity: Prisma.Decimal }[];
};

const signature = (
  row: Pick<
    ImportRow,
    'itemId' | 'unitSnapshot' | 'orderId' | 'externalOrderId' | 'externalItemId'
  >,
) =>
  JSON.stringify([
    row.itemId?.toString(),
    row.unitSnapshot,
    row.orderId,
    row.externalOrderId,
    row.externalItemId,
  ]);

export function planStartedRevision(current: CurrentLine[], groups: Group[]) {
  const available = groups.flatMap(({ row, components }) =>
    components.length ? components : [row],
  );
  const retained = new Map<number, CurrentLine>();
  const blockers: { lineId: string; picked: string; returnQuantity: string }[] =
    [];
  const stable = new Map<number, ImportRow>();
  const claimed = new Set<number>();
  const previous = new Map(
    groups.flatMap(({ previousRows }) =>
      [...previousRows].map(([next, old]) => [old, next] as const),
    ),
  );
  const nextByNumber = new Map(available.map((row) => [row.rowNumber, row]));
  const ordinary = new Map(
    groups
      .filter(({ components }) => !components.length)
      .map(({ row }) => [row.rowNumber, row]),
  );
  const workLines = current.filter((row) => row.sourceAssembly === null);
  for (const old of workLines) {
    const number = previous.get(old.id);
    const next =
      number === undefined
        ? old.kitLineId === null
          ? ordinary.get(old.rowNumber)
          : undefined
        : nextByNumber.get(number);
    if (next && claimed.has(next.rowNumber)) continue;
    if (!next?.itemId || signature(next) !== signature(old)) continue;
    stable.set(old.rowNumber, next);
    claimed.add(next.rowNumber);
    retained.set(next.rowNumber, old);
  }

  const unmatchedCounts = new Map<string, number>();
  for (const old of workLines) {
    if (stable.has(old.rowNumber)) continue;
    const key = signature(old);
    unmatchedCounts.set(key, (unmatchedCounts.get(key) ?? 0) + 1);
  }
  const candidates = new Map<string, ImportRow[]>();
  for (const next of available) {
    if (!next.itemId || claimed.has(next.rowNumber)) continue;
    const key = signature(next);
    const matches = candidates.get(key) ?? [];
    matches.push(next);
    candidates.set(key, matches);
  }
  for (const old of workLines.filter((row) => row.assemblyAllocations.length)) {
    const picked = old.assemblyAllocations.reduce(
      (sum, allocation) => sum.plus(allocation.quantity),
      new Prisma.Decimal(0),
    );
    const key = signature(old);
    const matches = candidates.get(key);
    const next =
      stable.get(old.rowNumber) ??
      (unmatchedCounts.get(key) === 1 && matches?.length === 1
        ? matches[0]
        : undefined);
    if (!next || picked.gt(next.quantity.toString())) {
      blockers.push({
        lineId: String(old.id),
        picked: picked.toString(),
        returnQuantity: (next
          ? picked.minus(next.quantity.toString())
          : picked
        ).toString(),
      });
      continue;
    }
    retained.set(next.rowNumber, old);
  }
  const currentById = new Map(current.map((row) => [row.id, row]));
  for (const { row, components, previousRows } of groups) {
    const old = previousRows.get(row.rowNumber);
    if (components.length && old !== undefined)
      retained.set(row.rowNumber, currentById.get(old)!);
  }
  return { retained, blockers };
}

export async function writeStartedRevision(
  tx: Prisma.TransactionClient,
  issueSheetId: bigint,
  current: WarehouseIssueSheetLine[],
  groups: Group[],
  retained: Map<number, WarehouseIssueSheetLine>,
) {
  const ids = [...retained.values()].map(({ id }) => id);
  const oldNumbers = new Set(current.map(({ rowNumber }) => rowNumber));
  const newNumbers = new Set(
    groups.flatMap(({ row, components }) => [
      row.rowNumber,
      ...components.map(({ rowNumber }) => rowNumber),
    ]),
  );
  let temporary = 1;
  for (const id of ids) {
    while (oldNumbers.has(temporary) || newNumbers.has(temporary)) temporary++;
    await tx.warehouseIssueSheetLine.update({
      where: { id },
      data: { rowNumber: temporary++, kitLineId: null },
    });
  }
  await tx.warehouseIssueSheetLine.deleteMany({
    where: { issueSheetId, id: { notIn: ids }, kitLineId: { not: null } },
  });
  await tx.warehouseIssueSheetLine.deleteMany({
    where: { issueSheetId, id: { notIn: ids } },
  });
  for (const { row, components } of groups) {
    const write = (data: ImportRow, kitLineId?: bigint) => {
      const existing = retained.get(data.rowNumber);
      return existing
        ? tx.warehouseIssueSheetLine.update({
            where: { id: existing.id },
            data: { ...data, kitLineId },
          })
        : tx.warehouseIssueSheetLine.create({
            data: { ...data, issueSheetId, kitLineId },
          });
    };
    const parent = await write(row);
    for (const component of components) await write(component, parent.id);
  }
}
