import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { formatStockQuantity } from "../lib/warehouse-quantity";
import "../ui/PageActions.css";
import "./WarehouseDocumentConflict.css";
import "./WarehouseDocumentStepper.css";
import "./WarehouseDocumentLocations.css";
import "./WarehouseDocumentActions.css";

type Action = { label: string; onClick: () => void; disabled?: boolean };

export function WarehouseDocumentActions({
  onBack,
  disabled,
  info,
}: {
  onBack: () => void;
  disabled?: boolean;
  info: Action;
}) {
  return (
    <div className="receipt-top-actions">
      <button
        className="page-back-button"
        type="button"
        disabled={disabled}
        onClick={onBack}
      >
        ← Назад
      </button>
      <button
        className="admin-icon-button"
        type="button"
        aria-label={info.label}
        title={info.label}
        disabled={info.disabled}
        onClick={info.onClick}
      >
        <Info size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

export function WarehouseDocumentHeading({ title }: { title: string }) {
  return (
    <header className="admin-page-header">
      <div>
        <h1>{title}</h1>
      </div>
    </header>
  );
}

export function WarehouseDocumentSteps({
  label,
  steps,
  index,
  disabled,
  onSelect,
}: {
  label: string;
  steps: { id: string; name: string; complete: boolean }[];
  index: number | null;
  disabled?: boolean;
  onSelect: (id: string, index: number) => void;
}) {
  return (
    <nav className="receipt-placement-progress" aria-label={label}>
      {steps.map(({ id, name, complete }, position) => (
        <button
          key={id}
          type="button"
          disabled={disabled}
          aria-label={`Позиция ${position + 1}: ${name}`}
          aria-current={position === index ? "step" : undefined}
          data-complete={complete}
          onClick={() => onSelect(id, position)}
        />
      ))}
    </nav>
  );
}

export function WarehouseDocumentPosition({
  index,
  total,
  children,
}: {
  index: number;
  total: number;
  children: ReactNode;
}) {
  return (
    <>
      <div className="receipt-placement-position">
        <span>Позиция</span>
        <strong>
          {index + 1} / {total}
        </strong>
      </div>
      <section className="admin-card receipt-placement-card">
        {children}
      </section>
    </>
  );
}

export function WarehouseDocumentQuantities({
  unit,
  values,
}: {
  unit?: string | null;
  values: { label: string; quantity: string }[];
}) {
  return (
    <dl className="receipt-placement-totals">
      {values.map(({ label, quantity }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {formatStockQuantity(quantity)} <small>{unit}</small>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function WarehouseDocumentNavigation({
  back,
  next,
}: {
  back: Action;
  next?: Action;
}) {
  return (
    <footer className="receipt-placement-navigation">
      <button
        type="button"
        className="admin-secondary-button"
        disabled={back.disabled}
        onClick={back.onClick}
      >
        {back.label}
      </button>
      {next && (
        <button
          type="button"
          className="admin-primary-button"
          disabled={next.disabled}
          onClick={next.onClick}
        >
          {next.label}
        </button>
      )}
    </footer>
  );
}
