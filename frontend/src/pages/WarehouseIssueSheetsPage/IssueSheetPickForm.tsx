import { SelectField } from "../../shared/ui/SelectField";
import { TextField } from "../../shared/ui/TextField";
import { Notice } from "../../shared/ui/Notice";
import type { useIssueSheetPicking } from "./useIssueSheetPicking";
export function IssueSheetPickForm({
  picking,
  unit,
  returning,
}: {
  picking: ReturnType<typeof useIssueSheetPicking>;
  unit: string;
  returning: boolean;
}) {
  const {
    stock,
    shelves,
    location,
    setLocation,
    quantity,
    setQuantity,
    validPick,
    loadError,
    saving,
    error,
  } = picking;
  return (
    <form
      className="admin-form"
      onSubmit={(event) => {
        event.preventDefault();
        void picking.pick();
      }}
    >
      <fieldset className="receipt-fields" disabled={saving || !!returning}>
        <SelectField
          label="Место хранения"
          required
          searchable
          value={location}
          onChange={setLocation}
          options={shelves.map(({ id, name, own, free }) => {
            const label = name
              .replace(/ · (Резерв заказа|Свободный остаток)$/, "")
              .replaceAll(" · ", " ");
            const details = [
              own > 0n &&
                `Резерв заказа${free > 0n ? ` ${display(own)} ${unit}` : ""}`,
              free > 0n &&
                `Свободный остаток${own > 0n ? ` ${display(free)} ${unit}` : ""}`,
            ]
              .filter(Boolean)
              .join(", ");
            const available = `${display(own + free)} ${unit}`;
            return {
              value: id,
              label,
              title: `${label} — ${details} — ${available}`,
              content: (
                <span className="receipt-location-option">
                  <span className="issue-sheet-shelf-label">
                    <span>{label}</span>
                    <span className="warehouse-item-identity-article">
                      {details}
                    </span>
                  </span>
                  <strong className="issue-sheet-allocation-quantity">
                    {available}
                  </strong>
                </span>
              ),
            };
          })}
        />
        <TextField
          label={`Количество, ${unit}`}
          required
          inputMode="decimal"
          value={returning ? "" : quantity}
          onChange={setQuantity}
        />
      </fieldset>
      {!!stock && !shelves.length && (
        <Notice>На полках нет доступного количества.</Notice>
      )}
      {loadError && <Notice tone="error">{loadError}</Notice>}
      {!returning && error && <Notice tone="error">{error}</Notice>}
      <button
        type="submit"
        className="admin-primary-button"
        disabled={!validPick || saving || !!returning}
      >
        Взять
      </button>
    </form>
  );
}
function display(quantity: bigint) {
  const fraction = String(quantity % 1000n)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return fraction
    ? `${quantity / 1000n},${fraction}`
    : String(quantity / 1000n);
}
