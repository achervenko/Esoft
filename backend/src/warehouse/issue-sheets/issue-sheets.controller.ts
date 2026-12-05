import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Session, type UserSession } from '@thallesp/nestjs-better-auth';
import type { Auth } from '../../auth/auth.config';
import { RequirePermission } from '../../auth/require-permission';
import { WAREHOUSE_PERMISSIONS } from '../warehouse.permissions';
import { WarehouseIssueSheetsService } from './issue-sheets.service';
import { WarehouseIssueSheetsQueryService } from './issue-sheets-query.service';
import { sheetRecord } from './issue-sheets.validation';
import { WarehouseIssueSheetPickingService } from './issue-sheets-picking.service';
import { WarehouseIssueSheetReturnService } from './issue-sheets-return.service';
import { WarehouseIssueSheetCreditService } from './issue-sheets-credit.service';

@Controller('api/warehouse/issue-sheets')
export class WarehouseIssueSheetsController {
  constructor(
    private readonly sheets: WarehouseIssueSheetsService,
    private readonly queries: WarehouseIssueSheetsQueryService,
    private readonly picking: WarehouseIssueSheetPickingService,
    private readonly returns: WarehouseIssueSheetReturnService,
    private readonly credits: WarehouseIssueSheetCreditService,
  ) {}
  @Get()
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  list(@Query() query: unknown) {
    return this.queries.list(query);
  }
  @Get(':id')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  findOne(@Param('id') id: string, @Session() session: UserSession<Auth>) {
    return this.queries.findOne(id, session.user.id);
  }
  @Get(':id/lines')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  lines(
    @Param('id') id: string,
    @Query() query: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    return this.queries.lines(id, query, session.user.id);
  }
  @Post()
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  create(@Body() body: unknown, @Session() session: UserSession<Auth>) {
    return this.sheets.create(body, session.user.id);
  }
  @Get(':id/totals')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  totals(@Param('id') id: string, @Session() session: UserSession<Auth>) {
    return this.queries.totals(id, session.user.id);
  }
  @Post(':id/lines/:lineId/pick')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  pick(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    return this.picking.pick(id, lineId, body, session.user.id);
  }
  @Post(':id/lines/:lineId/return')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  returnToShelf(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    return this.returns.returnToShelf(id, lineId, body, session.user.id);
  }
  @Post(':id/lines/:lineId/credit')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  credit(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    return this.credits.credit(id, lineId, body, session.user.id);
  }
  @Post(':id/lines')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  addLine(
    @Param('id') id: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    return this.sheets.addLine(id, body, session.user.id);
  }
  @Patch(':id/lines/:lineId')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  updateLine(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    return this.sheets.updateLine(id, lineId, body, session.user.id);
  }
  @Delete(':id/lines/:lineId')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  removeLine(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Session() session: UserSession<Auth>,
  ) {
    return this.sheets.removeLine(id, lineId, session.user.id);
  }
  @Post(':id/restore-orders')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  restoreOrders(
    @Param('id') id: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    sheetRecord(body ?? {}, []);
    return this.sheets.restoreOrders(id, session.user.id);
  }
  @Post(':id/ready')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  ready(
    @Param('id') id: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    sheetRecord(body ?? {}, []);
    return this.sheets.markReady(id, session.user.id);
  }
  @Post(':id/finalize')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  finalize(
    @Param('id') id: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    const { version } = sheetRecord(body ?? {}, ['version']);
    if (typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version))
      throw new BadRequestException(
        'Откройте актуальные итоги сборки перед выдачей.',
      );
    return this.sheets.finalize(id, session.user.id, version);
  }
  @Post(':id/cancel')
  @RequirePermission(WAREHOUSE_PERMISSIONS.ISSUE_SHEETS_MANAGE)
  cancel(
    @Param('id') id: string,
    @Body() body: unknown,
    @Session() session: UserSession<Auth>,
  ) {
    sheetRecord(body ?? {}, []);
    return this.sheets.cancel(id, session.user.id);
  }
}
