import { HttpException, Injectable, Logger } from '@nestjs/common';
import { OneCIssueSheetDocumentService } from './one-c-issue-sheet-document.service';
import { OneCIssueSheetSnapshotsService } from './one-c-issue-sheet-snapshots.service';
import {
  parseOneCIssueSheetDocument,
  parseOneCIssueSheetPage,
} from './one-c-issue-sheets';
import type { IntegrationHttpClient } from '../../integrations/integration.contracts';
import { readOneCDocumentPages } from '../../integrations/one-c-document-pages';
import { IntegrationFailure } from '../../integrations/integration-errors';

type DocumentResult = {
  externalId: string;
  number: string;
  outcome: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  errorCode: string | null;
};
type PeriodCounts = {
  received: number;
  processed: number;
  skipped: number;
  errors: number;
};

function documentErrorCode(error: unknown) {
  if (error instanceof IntegrationFailure) return error.code;
  const response = error instanceof HttpException ? error.getResponse() : null;
  return response &&
    typeof response === 'object' &&
    'code' in response &&
    typeof response.code === 'string'
    ? response.code
    : 'ONE_C_ISSUE_SHEETS_IMPORT_FAILED';
}

@Injectable()
export class OneCIssueSheetImportService {
  private readonly logger = new Logger(OneCIssueSheetImportService.name);
  constructor(
    private readonly snapshots: OneCIssueSheetSnapshotsService,
    private readonly document: OneCIssueSheetDocumentService,
  ) {}

  async importPeriod(
    client: IntegrationHttpClient,
    sourceSystem: string,
    actor: string,
    period: { dateFrom: string; dateTo: string },
    signal?: AbortSignal,
    onProgress?: (counts: PeriodCounts) => void,
    assertCurrent?: () => Promise<void>,
  ) {
    const results: DocumentResult[] = [];
    const counts = {
      received: 0,
      processed: 0,
      skipped: 0,
      errors: 0,
    };
    try {
      const documents = await readOneCDocumentPages(
        client,
        period,
        {
          resource: 'sheets',
          timeoutCode: 'ONE_C_ISSUE_SHEETS_TIMEOUT',
          parse: parseOneCIssueSheetPage,
        },
        signal,
      );
      const received = await this.snapshots.archive(
        documents,
        sourceSystem,
        actor,
        signal,
        assertCurrent,
      );
      counts.received = documents.length;
      onProgress?.({ ...counts });
      for (const document of received) {
        signal?.throwIfAborted();
        await assertCurrent?.();
        signal?.throwIfAborted();
        const identity = { externalId: document.id, number: document.number };
        let normalized:
          ReturnType<typeof parseOneCIssueSheetDocument> | undefined;
        let errorCode: string | null = null;
        try {
          normalized = parseOneCIssueSheetDocument(document.raw);
          await this.document.importDocument(
            normalized,
            sourceSystem,
            actor,
            signal,
            true,
          );
          counts.processed++;
          results.push({ ...identity, outcome: 'SUCCESS', errorCode: null });
        } catch (error) {
          signal?.throwIfAborted();
          errorCode = documentErrorCode(error);
          const response =
            error instanceof HttpException ? error.getResponse() : null;
          const recorded =
            response &&
            typeof response === 'object' &&
            'recorded' in response &&
            response.recorded === true;
          const skipped =
            errorCode === 'WAREHOUSE_ISSUE_SHEET_WAREHOUSE_UNMAPPED';
          if (recorded) counts.processed++;
          else if (skipped) counts.skipped++;
          else counts.errors++;
          results.push({
            ...identity,
            outcome: recorded ? 'SUCCESS' : skipped ? 'SKIPPED' : 'FAILED',
            errorCode,
          });
        }
        await this.snapshots.recordResult(
          sourceSystem,
          actor,
          document.hash,
          normalized,
          errorCode,
        );
        onProgress?.({ ...counts });
      }
    } finally {
      await this.document
        .publishArrivals(sourceSystem, actor)
        .catch((error: unknown) =>
          this.logger.error(
            'Не удалось опубликовать сводку по загруженным листам сборки.',
            error,
          ),
        );
    }
    signal?.throwIfAborted();
    const outcome: 'SUCCESS' | 'FAILED' | 'PARTIAL_FAILURE' =
      counts.errors === 0
        ? 'SUCCESS'
        : counts.processed === 0
          ? 'FAILED'
          : 'PARTIAL_FAILURE';
    return {
      ...counts,
      documents: results,
      outcome,
      errorCode:
        results.find(
          (result) => result.outcome !== 'SKIPPED' && result.errorCode,
        )?.errorCode ?? null,
    };
  }

  importDocument(
    document: ReturnType<typeof parseOneCIssueSheetDocument>,
    sourceSystem: string,
    actor: string,
    signal?: AbortSignal,
  ) {
    return this.document.importDocument(document, sourceSystem, actor, signal);
  }
}
