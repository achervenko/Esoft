import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertTransactionPermission } from '../../auth/transaction-permission';
import type { IntegrationFlowHandler } from '../../integrations/integration.contracts';
import { IntegrationFailure } from '../../integrations/integration-errors';
import { IntegrationRegistry } from '../../integrations/integration-registry';
import { PrismaService } from '../../prisma/prisma.service';
import { importScheduledDocumentWindow } from '../receipt-integration/invoice-schedule-import';
import {
  assertInvoiceConfiguration,
  interruptionCode,
  invoiceRunFailure,
  type InvoiceRunResult,
} from '../receipt-integration/invoice-schedule-policy';
import {
  claimScheduledWindow,
  finishInvoiceRun,
} from '../receipt-integration/invoice-schedule-state';
import { readInvoiceSchedule } from '../receipt-integration/invoice-schedule';
import { OneCIssueSheetImportService } from './one-c-issue-sheet-import.service';

export const issueSheetFlowCode = 'warehouse.issue-sheets';
const runTimeout = 240_000;
export const issueSheetLeaseMs = runTimeout + 30_000;

@Injectable()
export class OneCIssueSheetFlow
  implements IntegrationFlowHandler, OnModuleInit
{
  readonly flowCode = issueSheetFlowCode;
  readonly name = 'Листы сборки';
  readonly owner = 'warehouse';
  readonly systemTypes = ['ONE_C'];
  readonly configVersions = [1];
  readonly incomingActions = [];
  readonly actorPermissions = ['warehouse.issue-sheets.manage'] as const;

  constructor(
    private readonly registry: IntegrationRegistry,
    private readonly prisma: PrismaService,
    private readonly importer: OneCIssueSheetImportService,
  ) {}

  onModuleInit() {
    this.registry.registerFlow(this);
  }

  async readScheduleSummaries(
    tx: Prisma.TransactionClient,
    flows: readonly { sourceId: string }[],
  ) {
    const states = await tx.warehouseInvoiceSyncState.findMany({
      where: {
        flowCode: this.flowCode,
        sourceId: { in: flows.map((flow) => flow.sourceId) },
      },
      select: { sourceId: true, lastOutcome: true, lastErrorCode: true },
    });
    return new Map(
      states.map(({ sourceId, lastOutcome, lastErrorCode }) => [
        sourceId,
        { outcome: lastOutcome, errorCode: lastErrorCode },
      ]),
    );
  }

  validateConfig(_version: number, config: unknown) {
    readInvoiceSchedule(config);
  }

  validateEvent(): never {
    throw new IntegrationFailure('ONE_C_ISSUE_SHEETS_PUSH_UNSUPPORTED', false);
  }

  handle(): Promise<never> {
    return Promise.reject(
      new IntegrationFailure('ONE_C_ISSUE_SHEETS_PUSH_UNSUPPORTED', false),
    );
  }

  private findFlow(tx: Prisma.TransactionClient, sourceId: string) {
    return tx.integrationFlow.findFirst({
      where: {
        flowCode: this.flowCode,
        sourceId,
        isActive: true,
        source: { systemType: 'ONE_C', isActive: true },
      },
      include: { source: true },
    });
  }

  async runScheduled(sourceId: string, signal: AbortSignal, now = new Date()) {
    if (signal.aborted) return;
    const requestedAt = performance.now();
    const claimed = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM integration_sources WHERE id=${sourceId}::uuid FOR UPDATE`;
        if (signal.aborted) return;
        const flow = await this.findFlow(tx, sourceId);
        if (!flow) return;
        const claim = await claimScheduledWindow(
          tx,
          flow,
          now,
          issueSheetLeaseMs,
        );
        return claim && { ...claim, source: flow.source };
      },
      { isolationLevel: 'ReadCommitted' },
    );
    if (!claimed) return;

    const { run, state, schedule, source } = claimed;
    const deadline = AbortSignal.timeout(
      Math.max(0, runTimeout - Math.ceil(performance.now() - requestedAt)),
    );
    const runSignal = AbortSignal.any([signal, deadline]);
    const assertCurrent = async () =>
      assertInvoiceConfiguration(
        await this.findFlow(this.prisma, sourceId),
        state.configurationHash,
      );
    let result: InvoiceRunResult;
    try {
      await this.prisma.$transaction((tx) =>
        assertTransactionPermission(
          tx,
          source.actorUserId,
          'warehouse.issue-sheets.manage',
          source.code,
        ),
      );
      if (!new URL(source.baseUrl).pathname.endsWith('/hs/docs/'))
        throw new IntegrationFailure(
          'ONE_C_ISSUE_SHEETS_SOURCE_URL_INVALID',
          false,
        );
      const client = this.registry
        .adapter(source.systemType)
        .createHttpClient(source);
      result = await importScheduledDocumentWindow(
        async (period) => {
          const imported = await this.importer.importPeriod(
            client,
            source.code,
            source.actorUserId,
            period,
            runSignal,
            undefined,
            assertCurrent,
          );
          return {
            outcome: imported.outcome,
            documents: imported.documents.map((row) => ({
              id: row.externalId,
              outcome: row.outcome === 'SUCCESS' ? 'PROCESSED' : row.outcome,
              code:
                row.outcome === 'SKIPPED'
                  ? undefined
                  : (row.errorCode ?? undefined),
            })),
          };
        },
        run.periodFrom,
        run.periodTo,
        schedule.format,
        runSignal,
        assertCurrent,
      );
    } catch (error) {
      result = invoiceRunFailure(error, signal, deadline);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM integration_sources WHERE id=${sourceId}::uuid FOR UPDATE`;
      try {
        assertInvoiceConfiguration(
          await this.findFlow(tx, sourceId),
          state.configurationHash,
        );
      } catch (error) {
        if (!(error instanceof IntegrationFailure)) throw error;
        result = { ...result, outcome: 'FAILED', errorCode: error.code };
      }
      const interrupted = interruptionCode(signal, deadline);
      if (interrupted)
        result = { ...result, outcome: 'FAILED', errorCode: interrupted };
      await finishInvoiceRun(tx, state, run.id, result);
    });
    return result;
  }
}
