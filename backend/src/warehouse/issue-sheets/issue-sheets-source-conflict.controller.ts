import { Body, Controller, Param, Post } from '@nestjs/common';
import { Session, type UserSession } from '@thallesp/nestjs-better-auth';
import type { Auth } from '../../auth/auth.config';
import { RequirePermission } from '../../auth/require-permission';
import { WAREHOUSE_PERMISSIONS } from '../warehouse.permissions';
import { sheetConflict } from './issue-sheets.model';
import { WarehouseIssueSheetConflictService } from './issue-sheets-source-conflict.service';
import { sheetRecord } from './issue-sheets.validation';

@Controller('api/warehouse/issue-sheets/:id/conflict')
export class WarehouseIssueSheetConflictController {
  constructor(private readonly conflicts: WarehouseIssueSheetConflictService) {}

  @Post('open')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  open(
    @Param('id') id: string,
    @Body() value: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    const { revision } = sheetRecord(value ?? {}, ['revision']);
    if (revision !== undefined && typeof revision !== 'string')
      sheetConflict(
        'WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED',
        'Откройте конфликт заново.',
      );
    return this.conflicts.open(id, session.user.id, revision);
  }

  @Post('resolve')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  resolve(
    @Param('id') id: string,
    @Body() value: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    const { revision, decision, reason } = sheetRecord(value, [
      'revision',
      'decision',
      'reason',
    ]);
    if (
      typeof revision !== 'string' ||
      (decision !== 'KEEP' &&
        decision !== 'ACCEPT_CANCEL' &&
        decision !== 'ACCEPT') ||
      (reason !== undefined && typeof reason !== 'string')
    )
      sheetConflict(
        'WAREHOUSE_ISSUE_SHEET_CONFLICT_DECISION',
        'Укажите редакцию и решение по конфликту.',
      );
    return this.conflicts.resolve(
      id,
      session.user.id,
      revision,
      decision,
      reason,
    );
  }
}
