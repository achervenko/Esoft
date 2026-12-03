import type { IssueSheetLine } from "../../shared/api/warehouse-issue-sheets-api";
import { quantityMillis } from "../../shared/lib/warehouse-quantity";

export function collectedMillis(line: IssueSheetLine) {
  return (
    (quantityMillis(line.pickedQuantity) ?? 0n) +
    (quantityMillis(line.issuedQuantity) ?? 0n)
  );
}

export function decimalQuantity(quantity: bigint) {
  const fraction = String(quantity % 1000n)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return fraction
    ? `${quantity / 1000n}.${fraction}`
    : String(quantity / 1000n);
}

export function kitQuantityPerComponent(
  kit: IssueSheetLine,
  component: IssueSheetLine,
) {
  // The importer stores each component's exact per-kit quantity multiplied by the kit count.
  const kits = quantityMillis(kit.requiredQuantity) ?? 0n;
  const total = (quantityMillis(component.requiredQuantity) ?? 0n) * 1000n;
  return kits > 0n && total % kits === 0n ? total / kits : 0n;
}

export function kitProgress(kit: IssueSheetLine, components: IssueSheetLine[]) {
  const planned = (quantityMillis(kit.requiredQuantity) ?? 0n) / 1000n;
  return components.reduce(
    (complete, component) => {
      const perKit = kitQuantityPerComponent(kit, component);
      const available = perKit > 0n ? collectedMillis(component) / perKit : 0n;
      return available < complete ? available : complete;
    },
    components.length ? planned : 0n,
  );
}

export function issueSheetPositions(allLines: IssueSheetLine[]) {
  return allLines
    .filter((line) => line.kitLineId === null)
    .flatMap((line) =>
      line.sourceAssembly === null
        ? [line]
        : allLines.filter((entry) => entry.kitLineId === line.id),
    );
}
