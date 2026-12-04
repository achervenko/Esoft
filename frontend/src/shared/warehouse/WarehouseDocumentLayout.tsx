import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useMediaQuery } from "../lib/useMediaQuery";
import {
  formatBusinessDateTime,
  getBusinessDateString,
} from "../lib/business-date";
import "./WarehouseDocumentList.css";

export function WarehouseDocumentLayout({
  table,
  cards,
  minTableWidth,
}: {
  table: ReactNode;
  cards: ReactNode;
  minTableWidth?: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [narrowContainer, setNarrowContainer] = useState(false);
  const mobileViewport = useMediaQuery("(max-width: 760px)");
  const mobile = mobileViewport || narrowContainer;
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      const minimum =
        minTableWidth ??
        (Number.parseFloat(
          getComputedStyle(element).getPropertyValue(
            "--receipt-table-min-width",
          ),
        ) ||
          650);
      if (width > 0) setNarrowContainer(width < minimum);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [minTableWidth]);
  return (
    <div className="receipt-list-layout" ref={container}>
      {mobile ? cards : table}
    </div>
  );
}

export const WarehouseReceivedTime = memo(function WarehouseReceivedTime({
  value,
  today,
}: {
  value: string;
  today: string;
}) {
  const previousDay = new Date(`${today}T00:00:00Z`);
  previousDay.setUTCDate(previousDay.getUTCDate() - 1);
  const yesterday = previousDay.toISOString().slice(0, 10);
  const day = getBusinessDateString(new Date(value));
  const relativeDay =
    day === today ? "Сегодня" : day === yesterday ? "Вчера" : null;
  const time = formatBusinessDateTime(value, {
    hour: "2-digit",
    minute: "2-digit",
  });
  const date = formatBusinessDateTime(value, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return (
    <time dateTime={value} title={formatBusinessDateTime(value)}>
      <span>{relativeDay ? time : date}</span>
      <small className="receipt-hint">{relativeDay ?? time}</small>
    </time>
  );
});
