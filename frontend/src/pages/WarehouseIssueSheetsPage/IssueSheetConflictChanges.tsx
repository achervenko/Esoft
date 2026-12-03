import type { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { formatStockQuantity } from "../../shared/lib/warehouse-quantity";
import "./IssueSheetConflictChanges.css";

type Conflict = Awaited<ReturnType<typeof issueSheetsApi.openConflict>>;
type Position = NonNullable<Conflict["changes"]>[number]["before"];

function PositionDetails({ position }: { position: Position }) {
  if (!position) return <span>—</span>;
  return (
    <div>
      <strong>{position.name}</strong>
      {position.article && <small>{position.article}</small>}
      <span>
        {formatStockQuantity(position.quantity)} {position.unit}
      </span>
      {position.kit && <small>Комплект «{position.kit}»</small>}
      {position.orderNumber && <small>Заказ 1С {position.orderNumber}</small>}
    </div>
  );
}

export function IssueSheetConflictChanges({
  conflict,
  currentNumber,
}: {
  conflict: Conflict;
  currentNumber: string;
}) {
  const { changes, document } = conflict;
  if (document.status === "CANCELED") return <p>1С отменила лист сборки.</p>;
  return (
    <section
      className="issue-sheet-conflict-changes"
      aria-label="Изменения из 1С"
    >
      <strong>Изменения из 1С</strong>
      {document.number && document.number !== currentNumber && (
        <p>
          Номер листа {currentNumber} → {document.number}
        </p>
      )}
      {changes?.length ? (
        <ul>
          {changes.map(({ before, after }, index) => (
            <li key={index}>
              <div>
                <small>Было в ESoft</small>
                <PositionDetails position={before} />
              </div>
              <div>
                <small>Стало в 1С</small>
                <PositionDetails position={after} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>Нет изменений по позициям.</p>
      )}
    </section>
  );
}
