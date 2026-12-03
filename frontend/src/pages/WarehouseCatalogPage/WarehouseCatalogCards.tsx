import { Image } from "lucide-react";
import { useState } from "react";
import {
  warehouseCatalogPhotosApi,
  type WarehouseCatalogListItem,
  type WarehouseItem,
} from "../../shared/api/warehouse-catalog-api";
import { useWindowedGrid } from "../../shared/lib/useWindowedGrid";

function CatalogCardPhoto({ item }: { item: WarehouseCatalogListItem }) {
  const [unavailable, setUnavailable] = useState<number>();
  const photoId = item.primaryPhotoId;
  if (photoId && photoId !== unavailable) {
    return (
      <img
        className="warehouse-catalog-card-photo"
        alt={item.name}
        src={warehouseCatalogPhotosApi.url(item.id, photoId, true)}
        crossOrigin="use-credentials"
        loading="lazy"
        decoding="async"
        onError={() => setUnavailable(photoId)}
      />
    );
  }
  return (
    <div
      className="warehouse-catalog-card-photo warehouse-catalog-card-photo--empty"
      role="img"
      aria-label="Фотография скоро появится"
    >
      <Image aria-hidden="true" size={36} strokeWidth={1.4} />
      <span>Скоро здесь будет фотография</span>
    </div>
  );
}
export function WarehouseCatalogCards({
  items,
  canManage,
  onEdit,
}: {
  items: WarehouseCatalogListItem[];
  canManage: boolean;
  onEdit: (item: WarehouseItem) => void;
}) {
  const gridWindow = useWindowedGrid(items.length);
  return (
    <div
      ref={gridWindow.gridRef}
      className="warehouse-catalog-cards"
      role="list"
      aria-label="Номенклатура склада"
    >
      {gridWindow.before > 0 && (
        <div
          aria-hidden="true"
          style={{ gridColumn: "1 / -1", height: gridWindow.before }}
        />
      )}
      {items.slice(gridWindow.start, gridWindow.end).map((item, index) => (
        <article
          data-grid-index={gridWindow.start + index}
          aria-posinset={gridWindow.start + index + 1}
          aria-setsize={items.length}
          role="listitem"
          key={item.id}
          aria-labelledby={`warehouse-item-${item.id}`}
          className={`warehouse-catalog-card${item.isActive ? "" : " inactive-surface"}`}
        >
          <CatalogCardPhoto item={item} />
          <div className="warehouse-catalog-card-content">
            <h2
              id={`warehouse-item-${item.id}`}
              className="warehouse-catalog-article"
            >
              {item.article}
            </h2>
            <p className="warehouse-catalog-name">{item.name}</p>
            {canManage && (
              <div className="warehouse-catalog-card-actions">
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => onEdit(item)}
                >
                  Изменить
                </button>
              </div>
            )}
          </div>
        </article>
      ))}
      {gridWindow.after > 0 && (
        <div
          aria-hidden="true"
          style={{ gridColumn: "1 / -1", height: gridWindow.after }}
        />
      )}
    </div>
  );
}
