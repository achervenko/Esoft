import { warehousesApi, type Warehouse } from "../api/warehouses-api";

export async function listAllWarehouses(
  activeOnly: boolean,
  signal: AbortSignal,
) {
  const rows: Warehouse[] = [];
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ page: String(page), limit: "100" });
    if (activeOnly) query.set("isActive", "true");
    const result = await warehousesApi.list(query, signal);
    rows.push(...result.items);
    if (rows.length >= result.total || !result.items.length) return rows;
  }
}
