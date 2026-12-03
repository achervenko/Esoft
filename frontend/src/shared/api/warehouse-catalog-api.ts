import { request } from "./api-client";
import { API_URL } from "./api-config";
import { ApiRequestError, getApiErrorMessage } from "./api-error";

export type WarehouseItem = {
  id: string;
  article: string;
  name: string;
  unit: string;
  comment: string | null;
  isActive: boolean;
};
export type WarehouseCatalogListItem = WarehouseItem & {
  primaryPhotoId: number | null;
};
export type WarehouseItemInput = Pick<
  WarehouseItem,
  "article" | "name" | "unit" | "comment"
>;
export type WarehouseCatalogList = {
  items: WarehouseCatalogListItem[];
  total: number;
  limit: number;
  offset: number;
};
export type WarehouseCatalogError = { message: string; field?: "article" };
export function warehouseCatalogError(error: unknown): WarehouseCatalogError {
  if (error instanceof ApiRequestError) {
    if (error.code === "WAREHOUSE_ARTICLE_EXISTS")
      return {
        message: "Номенклатура с таким артикулом уже существует.",
        field: "article",
      };
    if (error.code === "WAREHOUSE_UNIT_IN_USE")
      return {
        message:
          "Нельзя изменить единицу измерения: позиция уже используется в складских операциях.",
      };
  }
  return { message: getApiErrorMessage(error) };
}
const base = "/api/warehouse/items";
export type WarehouseCatalogPhoto = {
  id: number;
  displayName: string;
  isPrimary: boolean;
};
const photosPath = (id: string) => `${base}/${id}/photos`;
export const warehouseCatalogPhotosApi = {
  list: (id: string, signal?: AbortSignal) =>
    request<WarehouseCatalogPhoto[]>(photosPath(id), { signal }),
  upload: (id: string, file: File, requestKey: string) => {
    const body = new FormData();
    body.set("file", file);
    body.set("requestKey", requestKey);
    return request<WarehouseCatalogPhoto>(photosPath(id), {
      method: "POST",
      body,
    });
  },
  url: (id: string, photoId: number, thumbnail = false) =>
    `${API_URL}${photosPath(id)}/${photoId}${thumbnail ? "?size=medium" : ""}`,
  setPrimary: (id: string, photoId: number) =>
    request<WarehouseCatalogPhoto>(`${photosPath(id)}/${photoId}/primary`, {
      method: "PATCH",
    }),
  remove: (id: string, photoId: number) =>
    request<WarehouseCatalogPhoto>(`${photosPath(id)}/${photoId}`, {
      method: "DELETE",
    }),
};
export const warehouseCatalogApi = {
  list: (query: URLSearchParams, signal?: AbortSignal) =>
    request<WarehouseCatalogList>(`${base}?${query}`, { signal }),
  get: (id: string, signal?: AbortSignal) =>
    request<WarehouseItem>(`${base}/${id}`, { signal }),
  create: (input: WarehouseItemInput) =>
    request<WarehouseItem>(base, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  update: (id: string, input: Partial<WarehouseItemInput>) =>
    request<WarehouseItem>(`${base}/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  setStatus: (id: string, isActive: boolean) =>
    request<WarehouseItem>(`${base}/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ isActive }),
    }),
};
