import { request } from "./api-client";

export type IssueSheetStatus =
  | "DRAFT"
  | "READY"
  | "IN_PROGRESS"
  | "PROCESSED"
  | "PROCESSED_WITH_SHORTAGE"
  | "CANCELLED";

export type IssueSheetSummary = {
  id: string;
  warehouseId: string;
  externalId: string | null;
  name: string;
  status: IssueSheetStatus;
  createdAt: string;
  hasSourceConflict: boolean;
  sourceWarning: string | null;
  relatedPickedSheet?: { id: string; name: string } | null;
  collectedQuantity: string;
  totalQuantity: string;
  unmappedLineCount?: number;
};

export type IssueSheet = Omit<
  IssueSheetSummary,
  "collectedQuantity" | "totalQuantity"
> & {
  conflictRevision?: string | null;
  sourceDate?: string | null;
  sourceHash?: string | null;
  itemAvailabilityRevision?: string | null;
};

export type IssueSheetLine = {
  id: string;
  itemId: string | null;
  orderId?: string | null;
  order?: { number: string } | null;
  allocations?: {
    id: string;
    fromLocationId: string;
    fromLocationName: string;
    reservationId: string | null;
    quantity: string;
  }[];
  matchingStatus: "UNMATCHED" | "MATCHED" | "ERROR";
  itemIssue?: "INACTIVE" | "UNIT_MISMATCH" | null;
  kitLineId: string | null;
  sourceAssembly: unknown;
  sourceName: string | null;
  sourceArticle: string | null;
  unitSnapshot: string | null;
  requiredQuantity: string;
  pickedQuantity: string;
  issuedQuantity: string;
  remainingToPick: string;
  error: string | null;
  orderError: string | null;
};

export type IssueSheetConflictBlocker = {
  lineId: string;
  returnQuantity: string;
  picked: string;
};

export const issueSheetsApi = {
  finalize: (id: string, version: string) =>
    sheetCommand(id, "finalize", { version }),
  totals: (id: string, signal: AbortSignal) =>
    request<{ sheet: IssueSheet; lines: IssueSheetLine[]; version: string }>(
      `/api/warehouse/issue-sheets/${id}/totals`,
      { signal },
    ),
  openConflict: (id: string, revision?: string) =>
    request<{
      revision: string;
      document: { status: string; number?: string; date?: string };
      changes?: {
        before: IssueSheetConflictPosition | null;
        after: IssueSheetConflictPosition | null;
      }[];
      blockers: IssueSheetConflictBlocker[];
    }>(`/api/warehouse/issue-sheets/${id}/conflict/open`, {
      method: "POST",
      body: JSON.stringify({ revision }),
    }),
  resolveConflict: (
    id: string,
    input: { revision: string; decision: string; reason?: string },
  ) => sheetCommand(id, "conflict/resolve", input),
  pick: (
    id: string,
    lineId: string,
    input: {
      itemId: string;
      fromLocationId: string;
      quantity: string;
      requestKey: string;
    },
  ) => sheetCommand<{ operationId: string }>(id, `lines/${lineId}/pick`, input),
  returnToShelf: (
    id: string,
    lineId: string,
    input: {
      toLocationId: string;
      allocations: { allocationId: string; quantity: string }[];
      requestKey: string;
      revision?: string;
    },
  ) =>
    sheetCommand<{ operationId: string }>(id, `lines/${lineId}/return`, input),
  matchLine(id: string, line: IssueSheetLine, itemId: string) {
    return request(`/api/warehouse/issue-sheets/${id}/lines/${line.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        itemId,
        matchingStatus: "MATCHED",
        error: null,
        unitSnapshot: line.unitSnapshot,
      }),
    });
  },
  get(id: string, signal: AbortSignal) {
    return request<IssueSheet>(`/api/warehouse/issue-sheets/${id}`, { signal });
  },
  async lines(id: string, signal: AbortSignal) {
    const items: IssueSheetLine[] = [];
    for (let page = 1; ; page++) {
      const result = await request<{ items: IssueSheetLine[]; total: number }>(
        `/api/warehouse/issue-sheets/${id}/lines?page=${page}&limit=100`,
        { signal },
      );
      items.push(...result.items);
      if (items.length >= result.total || !result.items.length) return items;
    }
  },
  list(query: URLSearchParams, signal: AbortSignal) {
    return request<{
      items: IssueSheetSummary[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/warehouse/issue-sheets?${query}`, { signal });
  },
};

type IssueSheetConflictPosition = {
  name: string;
  article: string | null;
  quantity: string;
  unit: string | null;
  orderId: string | null;
  orderNumber: string | null;
  kit: string | null;
};

function sheetCommand<T = unknown>(id: string, path: string, input: unknown) {
  return request<T>(`/api/warehouse/issue-sheets/${id}/${path}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}
