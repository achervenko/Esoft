import { AdminModal } from "../../shared/ui/AdminModal";
import { AdminFormActions } from "../../shared/ui/AdminFormControls";
import { SelectField } from "../../shared/ui/SelectField";
import { TextField } from "../../shared/ui/TextField";
import { Notice } from "../../shared/ui/Notice";
import type { useIssueSheetReturn } from "./useIssueSheetReturn";
export function IssueSheetReturnDialog({
  form,
  unit,
  saving,
  error,
}: {
  form: ReturnType<typeof useIssueSheetReturn>;
  unit: string;
  saving: boolean;
  error?: string;
}) {
  const {
    returning,
    destination,
    closeReturn,
    returnLocation,
    setReturnLocation,
    returnOptions,
    returnShelfError,
    quantity,
    setQuantity,
    canReturn,
  } = form;
  if (!returning || !destination) return null;
  return (
    <AdminModal
      title="Вернуть на полку"
      isCloseDisabled={saving}
      onClose={closeReturn}
    >
      <form
        className="admin-form"
        onSubmit={(event) => {
          event.preventDefault();
          void form.save();
        }}
      >
        <div className="issue-sheet-allocation-name">
          <SelectField
            label="Полка возврата"
            required
            searchable
            value={returnLocation}
            onChange={setReturnLocation}
            options={returnOptions}
            disabled={saving}
          />
          <small className="warehouse-item-identity-article">
            {destination.label}
          </small>
        </div>
        {returnShelfError && <Notice tone="error">{returnShelfError}</Notice>}
        <TextField
          label={`Количество, ${unit}`}
          required
          inputMode="decimal"
          value={quantity}
          onChange={setQuantity}
        />
        {error && <Notice tone="error">{error}</Notice>}
        <AdminFormActions
          isSaving={saving}
          submitDisabled={!canReturn}
          onClose={closeReturn}
        />
      </form>
    </AdminModal>
  );
}
