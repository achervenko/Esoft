import { WarehouseIssueSheetConflictController } from './issue-sheets-source-conflict.controller';
import { WarehouseIssueSheetConflictService } from './issue-sheets-source-conflict.service';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../../audit/audit.module';
import { WarehouseIssueSheetsController } from './issue-sheets.controller';
import { WarehouseIssueSheetsService } from './issue-sheets.service';
import { WarehouseIssueSheetsQueryService } from './issue-sheets-query.service';
import { WarehouseIssueSheetLinesService } from './issue-sheets-lines.service';
import { WarehouseIssueSheetLifecycleService } from './issue-sheets-lifecycle.service';
import { WarehouseIssueSheetExecutionService } from './issue-sheets-execution.service';
import { WarehouseIssueSheetTransactions } from './issue-sheets-transaction.service';
import { WarehouseCatalogModule } from '../catalog/catalog.module';
import { OneCIssueSheetDocumentService } from './one-c-issue-sheet-document.service';
import { OneCIssueSheetMappingService } from './one-c-issue-sheet-mapping.service';
import { OneCIssueSheetSnapshotsService } from './one-c-issue-sheet-snapshots.service';
import { OneCIssueSheetImportService } from './one-c-issue-sheet-import.service';
import { IntegrationsModule } from '../../integrations/integrations.module';
import { OneCIssueSheetFlow } from './one-c-issue-sheet-flow';
import { WarehouseIssueSheetPickingService } from './issue-sheets-picking.service';
import { WarehouseIssueSheetReturnService } from './issue-sheets-return.service';
import { WarehouseIssueSheetCreditService } from './issue-sheets-credit.service';
import { WarehouseStockModule } from '../stock/stock.module';
import { WarehouseReservationsModule } from '../reservations/reservations.module';
import { WarehouseNotificationsModule } from '../warehouse-notifications.module';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    WarehouseCatalogModule,
    IntegrationsModule,
    WarehouseStockModule,
    WarehouseReservationsModule,
    WarehouseNotificationsModule,
  ],
  controllers: [
    WarehouseIssueSheetsController,
    WarehouseIssueSheetConflictController,
  ],
  providers: [
    WarehouseIssueSheetConflictService,
    WarehouseIssueSheetsService,
    WarehouseIssueSheetsQueryService,
    WarehouseIssueSheetLinesService,
    WarehouseIssueSheetLifecycleService,
    WarehouseIssueSheetExecutionService,
    WarehouseIssueSheetTransactions,
    OneCIssueSheetDocumentService,
    OneCIssueSheetMappingService,
    OneCIssueSheetSnapshotsService,
    OneCIssueSheetImportService,
    OneCIssueSheetFlow,
    WarehouseIssueSheetPickingService,
    WarehouseIssueSheetReturnService,
    WarehouseIssueSheetCreditService,
  ],
  exports: [WarehouseIssueSheetsService, OneCIssueSheetImportService],
})
export class WarehouseIssueSheetsModule {}
