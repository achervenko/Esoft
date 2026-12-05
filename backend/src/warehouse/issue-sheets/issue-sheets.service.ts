import { Injectable } from '@nestjs/common';
import { WarehouseIssueSheetLinesService } from './issue-sheets-lines.service';
import { WarehouseIssueSheetLifecycleService } from './issue-sheets-lifecycle.service';

@Injectable()
export class WarehouseIssueSheetsService {
  constructor(
    private readonly lines: WarehouseIssueSheetLinesService,
    private readonly lifecycle: WarehouseIssueSheetLifecycleService,
  ) {}
  create(value: unknown, actor: string) {
    return this.lifecycle.create(value, actor);
  }
  addLine(sheetId: string, value: unknown, actor: string) {
    return this.lines.addLine(sheetId, value, actor);
  }
  updateLine(sheetId: string, lineId: string, value: unknown, actor: string) {
    return this.lines.updateLine(sheetId, lineId, value, actor);
  }
  removeLine(sheetId: string, lineId: string, actor: string) {
    return this.lines.removeLine(sheetId, lineId, actor);
  }
  markReady(id: string, actor: string) {
    return this.lifecycle.markReady(id, actor);
  }
  restoreOrders(id: string, actor: string) {
    return this.lines.restoreOrders(id, actor);
  }
  finalize(id: string, actor: string, version: string) {
    return this.lifecycle.finalize(id, actor, version);
  }
  cancel(id: string, actor: string) {
    return this.lifecycle.cancel(id, actor);
  }
}
