import type { IssueSheetStatus } from "../../shared/api/warehouse-issue-sheets-api";

export const issueSheetStatus: Record<IssueSheetStatus, string> = {
  DRAFT: "Черновик",
  READY: "Готов к сборке",
  IN_PROGRESS: "В сборке",
  PROCESSED: "Выдан",
  PROCESSED_WITH_SHORTAGE: "Выдан с недобором",
  CANCELLED: "Отменён",
};

export type SortKey = "name" | "status" | "createdAt";
export type IssueSheetSort = { key: SortKey; direction: "asc" | "desc" };
export const defaultSort: IssueSheetSort = {
  key: "createdAt",
  direction: "desc",
};
