export function WarehouseUnmappedItemsBadge({ count }: { count: number }) {
  return count > 0 ? (
    <span className="receipt-warning-badge">Сопоставьте товары: {count}</span>
  ) : null;
}
