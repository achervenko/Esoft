import { parseEquipmentViewTab } from "../modules/equipment-card/equipment-card-tabs";
import { getActiveTab } from "../pages/my-checklists/my-checklists.utils";
import {
  getHashRouteParam,
  getSafeReturnTo,
} from "../shared/lib/hash-navigation";

type EquipmentEditTab = "details" | "documents";

type AppRouteBase =
  | { kind: "orders"; orderId?: string; returnTo?: "#/dashboard" }
  | { kind: "dashboard" }
  | { date: string | null; kind: "calendar" }
  | { kind: "checklist-admin" }
  | { kind: "checklist-template-create"; copyFromTemplateId: number | null }
  | { kind: "checklist-template-view"; templateId: number }
  | { kind: "dictionaries" }
  | { kind: "warehouse-catalog" }
  | { kind: "warehouse-stock" }
  | { kind: "warehouse-reservations"; orderId?: string }
  | { kind: "warehouse-issue-sheets"; sheetId?: string }
  | {
      kind: "warehouse-receipts";
      receiptId?: string;
      creating?: boolean;
      returnTo?: "#/dashboard";
    }
  | {
      kind: "ppe";
      tab: "issue" | "journal" | "norms" | "catalog";
      employeeId?: number;
      positionId?: number;
    }
  | { kind: "equipment-list" }
  | { kind: "equipment-create" }
  | {
      kind: "equipment-edit";
      initialTab: EquipmentEditTab;
      returnTo: string;
      visibleId: number;
    }
  | {
      kind: "equipment-view";
      eventId: number | null;
      initialTab: ReturnType<typeof parseEquipmentViewTab>;
      returnTo: string;
      visibleId: number;
    }
  | { kind: "my-checklists-list"; route: string }
  | {
      kind: "my-checklists-view";
      checklistId: number;
      fallbackTab: ReturnType<typeof getActiveTab>;
    }
  | { kind: "production-calendar" }
  | { kind: "profile" }
  | { kind: "search" }
  | { kind: "users"; integrationTab: boolean };

export type AppRoute = AppRouteBase | { kind: "unknown" };

function parsePositiveRouteId(match: RegExpMatchArray | null) {
  if (!match) {
    return null;
  }

  const value = Number(match[1]);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parsePositiveParamId(value: string | null) {
  if (!value) {
    return null;
  }

  const parsedValue = Number(value);
  return Number.isInteger(parsedValue) && parsedValue > 0 ? parsedValue : null;
}

export function resolveAppRoute(route: string): AppRoute {
  const receiptPath = route.split("?")[0];
  const back =
    getHashRouteParam(route, "returnTo") === "#/dashboard"
      ? { returnTo: "#/dashboard" as const }
      : {};
  if (receiptPath === "#/warehouse/reservations") {
    const orderId = getHashRouteParam(route, "orderId");
    return orderId &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)
      ? { kind: "warehouse-reservations", orderId }
      : { kind: "warehouse-reservations" };
  }
  if (receiptPath === "#/orders") return { kind: "orders" };
  const orderMatch = receiptPath.match(
    /^#\/orders\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
  );
  if (orderMatch) return { kind: "orders", orderId: orderMatch[1], ...back };
  if (receiptPath === "#/warehouse/issue-sheets")
    return { kind: "warehouse-issue-sheets" };
  const sheetMatch = receiptPath.match(
    /^#\/warehouse\/issue-sheets\/([1-9]\d{0,18})$/,
  );
  if (sheetMatch && BigInt(sheetMatch[1]) <= 9223372036854775807n)
    return { kind: "warehouse-issue-sheets", sheetId: sheetMatch[1] };
  if (receiptPath === "#/warehouse/receipts")
    return { kind: "warehouse-receipts" };
  if (receiptPath === "#/warehouse/receipts/new")
    return { kind: "warehouse-receipts", creating: true };
  const receiptMatch = receiptPath.match(
    /^#\/warehouse\/receipts\/([1-9]\d{0,18})$/,
  );
  if (receiptMatch && BigInt(receiptMatch[1]) <= 9223372036854775807n)
    return { kind: "warehouse-receipts", receiptId: receiptMatch[1], ...back };
  if (route.split("?")[0] === "#/warehouse/stock")
    return { kind: "warehouse-stock" };
  if (
    route === "#/warehouse/catalog" ||
    route.startsWith("#/warehouse/catalog?")
  )
    return { kind: "warehouse-catalog" };
  const ppePositionId = parsePositiveRouteId(
    route.match(/^#\/ppe\/positions\/(\d+)(?:\?.*)?$/),
  );
  if (ppePositionId !== null)
    return { kind: "ppe", tab: "norms", positionId: ppePositionId };
  const ppeEmployeeId = parsePositiveRouteId(
    route.match(/^#\/ppe\/employees\/(\d+)(?:\?.*)?$/),
  );
  if (ppeEmployeeId !== null)
    return { kind: "ppe", tab: "issue", employeeId: ppeEmployeeId };
  if (route === "#/ppe" || route.startsWith("#/ppe?")) {
    const tab = getHashRouteParam(route, "tab");
    return {
      kind: "ppe",
      tab:
        tab === "journal" || tab === "norms" || tab === "catalog"
          ? tab
          : "norms",
    };
  }
  if (route === "#/dashboard") {
    return { kind: "dashboard" };
  }

  if (route === "#/calendar" || route.startsWith("#/calendar?")) {
    return {
      date: getHashRouteParam(route, "date"),
      kind: "calendar",
    };
  }

  if (route === "#/checklist-admin" || route.startsWith("#/checklist-admin?")) {
    return { kind: "checklist-admin" };
  }

  if (/^#\/checklist-admin\/templates\/new(?:\?.*)?$/.test(route)) {
    return {
      kind: "checklist-template-create",
      copyFromTemplateId: parsePositiveParamId(
        getHashRouteParam(route, "copyFrom"),
      ),
    };
  }

  const checklistTemplateViewId = parsePositiveRouteId(
    route.match(/^#\/checklist-admin\/templates\/(\d+)(?:\?.*)?$/),
  );

  if (checklistTemplateViewId !== null) {
    return {
      kind: "checklist-template-view",
      templateId: checklistTemplateViewId,
    };
  }

  if (route === "#/dictionaries" || route.startsWith("#/dictionaries?")) {
    return { kind: "dictionaries" };
  }

  if (route === "#/equipment") {
    return { kind: "equipment-list" };
  }

  if (route === "#/equipment/create") {
    return { kind: "equipment-create" };
  }

  const equipmentEditId = parsePositiveRouteId(
    route.match(/^#\/equipment\/(\d+)\/edit(?:\?.*)?$/),
  );

  if (equipmentEditId !== null) {
    const tab = getHashRouteParam(route, "tab");

    return {
      kind: "equipment-edit",
      initialTab: tab === "documents" ? "documents" : "details",
      returnTo: getSafeReturnTo(getHashRouteParam(route, "returnTo")),
      visibleId: equipmentEditId,
    };
  }

  const equipmentViewId = parsePositiveRouteId(
    route.match(/^#\/equipment\/(\d+)(?:\?.*)?$/),
  );

  if (equipmentViewId !== null) {
    return {
      eventId: parsePositiveParamId(getHashRouteParam(route, "eventId")),
      kind: "equipment-view",
      initialTab: parseEquipmentViewTab(getHashRouteParam(route, "tab")),
      returnTo: getSafeReturnTo(getHashRouteParam(route, "returnTo")),
      visibleId: equipmentViewId,
    };
  }

  if (route === "#/my-checklists" || route.startsWith("#/my-checklists?")) {
    return { kind: "my-checklists-list", route };
  }

  const myChecklistViewId = parsePositiveRouteId(
    route.match(/^#\/my-checklists\/(\d+)(?:\?.*)?$/),
  );

  if (myChecklistViewId !== null) {
    return {
      kind: "my-checklists-view",
      checklistId: myChecklistViewId,
      fallbackTab: getActiveTab(route),
    };
  }

  if (route === "#/profile") {
    return { kind: "profile" };
  }

  if (route === "#/production-calendar") {
    return { kind: "production-calendar" };
  }

  if (route === "#/search" || route.startsWith("#/search?")) {
    return { kind: "search" };
  }

  if (route === "#/users" || route === "#/users?tab=integration") {
    return { kind: "users", integrationTab: route !== "#/users" };
  }

  return { kind: "unknown" };
}
