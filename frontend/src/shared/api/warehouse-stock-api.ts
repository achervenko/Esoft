import { request } from "./api-client";
import type { Warehouse } from "./warehouses-api";
import type {
  StorageLocation,
  StorageLocationList,
} from "./storage-locations-api";
import type { WarehouseItem } from "./warehouse-catalog-api";
export type StockItem = Pick<
  WarehouseItem,
  "id" | "article" | "name" | "unit" | "isActive"
> & { photo: string | null };
export type StockReservationQuantities = {
  reservedQuantity: string;
  freeQuantity: string;
  reservationMismatch: boolean;
};
export type StockPosition = StockReservationQuantities & {
  id: string;
  item: StockItem;
  warehouse: Warehouse;
  quantity: string;
  locationsCount: number;
  locationsPreview: (StockReservationQuantities & {
    location: StorageLocation;
    quantity: string;
  })[];
};
export type StockDistribution = StockReservationQuantities & {
  item: StockItem;
  warehouse: Warehouse;
  totalQuantity: string;
  locations: (StockReservationQuantities & {
    reservations?: {
      reservationId: string;
      order: { id: string; number: string; name: string };
      quantity: string;
    }[];
    balanceId: string;
    location: StorageLocation & { purpose: "STANDARD" | "ASSEMBLY" };
    quantity: string;
  })[];
};
export type StockPage = {
  items: StockPosition[];
  total: number;
  page: number;
  limit: number;
};
export type StockLocation = StorageLocation & {
  purpose: "STANDARD" | "ASSEMBLY";
  itemsCount: number;
};
export type StockLocationItem = StockReservationQuantities & {
  id: string;
  item: Omit<StockItem, "photo">;
  quantity: string;
  reservations?: StockDistribution["locations"][number]["reservations"];
};
export type StockTransferInput = {
  distribution?: {
    freeQuantity: string;
    reservations: { reservationId: string; quantity: string }[];
  };
  requestKey: string;
  itemId: string;
  fromLocationId: string;
  toLocationId: string;
  quantity: string;
  comment: string;
};
export type StockConsolidationInput = {
  requestKey: string;
  itemId: string;
  fromWarehouseId: string;
  toLocationId: string;
  moves: Pick<
    StockTransferInput,
    "fromLocationId" | "quantity" | "distribution"
  >[];
};
export type StockAdjustmentInput = {
  requestKey: string;
  itemId: string;
  locationId: string;
  reason: string;
  attachments: string[];
} & (
  | {
      portion?: {
        reservationId?: string;
        expectedQuantity: string;
        actualQuantity: string;
      };
      shortageAllocations?: {
        reservationId: string;
        quantity: string;
        expectedQuantity: string;
      }[];
      actualQuantity: string;
      expectedQuantity: string;
    }
  | { type: "SURPLUS"; quantity: string }
);
export const warehouseStockApi = {
  previewLocationTransfer: (id: string, signal?: AbortSignal) =>
    request<{
      version: string;
      items: {
        id: string;
        article: string;
        name: string;
        unit: string;
        quantity: string;
        reservedQuantity: string;
      }[];
    }>(`/api/warehouse/transfers/move-location/${id}`, { signal }),
  moveLocation: (input: {
    requestKey: string;
    fromLocationId: string;
    toLocationId: string;
    version?: string;
  }) =>
    request<{ ids: string[] }>("/api/warehouse/transfers/move-location", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  locationsOverview: (query: URLSearchParams, signal?: AbortSignal) =>
    request<Omit<StockPage, "items"> & { items: StockLocation[] }>(
      `/api/warehouse/stock-overview/locations?${query}`,
      { signal },
    ),
  locationContents: (
    id: string,
    query: URLSearchParams,
    signal?: AbortSignal,
  ) =>
    request<Omit<StockPage, "items"> & { items: StockLocationItem[] }>(
      `/api/warehouse/stock-overview/locations/${id}?${query}`,
      { signal },
    ),
  balances: (query: URLSearchParams, signal?: AbortSignal) =>
    request<{
      items: {
        location: StorageLocation;
        quantity: string;
        freeQuantity: string;
      }[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/warehouse/stock?${query}`, { signal }),
  currentUserId: async () => {
    const session = await request<{ user: { id: string } } | null>(
      "/api/auth/get-session",
    );
    if (!session?.user.id)
      throw new Error("Войдите в систему для подтверждения перемещения.");
    return session.user.id;
  },
  uploadAdjustmentDocument: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<{ uploadId: string; originalName: string }>(
      "/api/warehouse/adjustments/documents",
      { method: "POST", body, signal: AbortSignal.timeout(120_000) },
    );
  },
  adjust: (input: StockAdjustmentInput) =>
    request("/api/warehouse/adjustments", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  consolidate: (input: StockConsolidationInput) =>
    request<{ ids: string[] }>("/api/warehouse/transfers/consolidate", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  warehouses: (query: URLSearchParams, signal?: AbortSignal) =>
    request<{ items: Warehouse[]; total: number; page: number; limit: number }>(
      `/api/warehouse/stock-overview/filters/warehouses?${query}`,
      { signal },
    ),
  storageLocations: (query: URLSearchParams, signal?: AbortSignal) =>
    request<StorageLocationList>(
      `/api/warehouse/stock-overview/filters/storage-locations?${query}`,
      { signal },
    ),
  list: (query: URLSearchParams, signal?: AbortSignal) =>
    request<StockPage>(`/api/warehouse/stock-overview?${query}`, { signal }),
  distribution: (itemId: string, warehouseId: string, signal?: AbortSignal) =>
    request<StockDistribution>(
      `/api/warehouse/stock-overview/items/${itemId}/warehouses/${warehouseId}`,
      { signal },
    ),
  transfer: (input: StockTransferInput) =>
    request<{ id: string }>("/api/warehouse/transfers", {
      method: "POST",
      body: JSON.stringify(input),
    }),
};
