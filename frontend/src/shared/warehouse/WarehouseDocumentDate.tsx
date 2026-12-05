import { CalendarDays } from "lucide-react";
import { formatCalendarDate } from "../lib/business-date";

export function WarehouseDocumentDate({
  label,
  date,
}: {
  label: string;
  date?: string | null;
}) {
  const day = date?.slice(0, 10);
  return (
    <p>
      <CalendarDays size={18} aria-hidden="true" />
      <span>
        {label}: {day ? formatCalendarDate(day) : "Без даты"}
      </span>
    </p>
  );
}
