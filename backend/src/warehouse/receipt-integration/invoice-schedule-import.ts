import { IntegrationFailure } from '../../integrations/integration-errors';
import type { OneCInvoicePeriodImportService } from './one-c-invoice-period-import.service';

type Result = {
  outcome: 'SUCCESS' | 'FAILED' | 'PARTIAL_FAILURE';
  documents: {
    id: string;
    outcome: 'PROCESSED' | 'FAILED' | 'SUPERSEDED' | 'SKIPPED';
    code?: string;
  }[];
};
type WindowResult = {
  outcome: Result['outcome'];
  errorCode: string | null;
  received: number;
  processed: number;
  skipped: number;
  errors: number;
};

export function importScheduledInvoiceWindow(
  importer: OneCInvoicePeriodImportService,
  code: string,
  from: Date,
  to: Date,
  format: (date: Date) => string,
  signal: AbortSignal,
  beforeRead: () => Promise<void>,
) {
  return importScheduledDocumentWindow(
    async (period) => {
      const result = await importer.importPeriod(
        code,
        period,
        signal,
        beforeRead,
      );
      return {
        outcome: result.outcome,
        documents: result.documents.map(({ invoiceId, outcome, code }) => ({
          id: invoiceId,
          outcome,
          code,
        })),
      };
    },
    from,
    to,
    format,
    signal,
    beforeRead,
  );
}

export async function importScheduledDocumentWindow(
  importPeriod: (period: {
    dateFrom: string;
    dateTo: string;
  }) => Promise<Result>,
  from: Date,
  to: Date,
  format: (date: Date) => string,
  signal: AbortSignal,
  beforeRead: () => Promise<void>,
): Promise<WindowResult> {
  const documents = new Map<string, Result['documents'][number]>();
  let outcome: Result['outcome'] = 'SUCCESS';
  let errorCode: string | null = null;

  async function read(first: Date, last: Date): Promise<void> {
    signal.throwIfAborted();
    await beforeRead();
    const firstLocal = Date.parse(format(first) + 'Z');
    const lastLocal = Date.parse(format(last) + 'Z');
    // An offset decrease repeats wall-clock times. Include both sides of the fold.
    const fold = Math.max(
      0,
      firstLocal - first.getTime() - (lastLocal - last.getTime()),
    );
    const dateFrom = new Date(firstLocal - fold).toISOString().slice(0, 19);
    const dateTo = new Date(lastLocal + fold).toISOString().slice(0, 19);
    let result: Result;
    try {
      result = await importPeriod({ dateFrom, dateTo });
    } catch (error) {
      const middle =
        Math.floor((first.getTime() + last.getTime()) / 2000) * 1000;
      if (
        !(error instanceof IntegrationFailure) ||
        (error.code !== 'ONE_C_INVOICES_RESPONSE_LIMIT' &&
          error.code !== 'ONE_C_INVOICES_TIMEOUT' &&
          error.code !== 'ONE_C_ISSUE_SHEETS_TIMEOUT') ||
        middle <= first.getTime() ||
        dateFrom === dateTo
      )
        throw error;
      await read(first, new Date(middle));
      await read(new Date(middle), last);
      return;
    }
    for (const document of result.documents)
      documents.set(document.id, document);
    if (result.outcome !== 'SUCCESS') {
      outcome =
        outcome === 'PARTIAL_FAILURE' ||
        [...documents.values()].some(
          (document) => document.outcome === 'PROCESSED',
        )
          ? 'PARTIAL_FAILURE'
          : result.outcome;
      errorCode =
        result.documents.find((document) => document.code)?.code ??
        'ONE_C_INVOICE_PERIOD_UNCONFIRMED';
    }
  }

  try {
    await read(from, to);
  } catch (error) {
    if (
      signal.aborted ||
      !documents.size ||
      !(error instanceof IntegrationFailure)
    )
      throw error;
    outcome = 'PARTIAL_FAILURE';
    errorCode = error.code;
  }
  const summary = [...documents.values()];
  const processed = summary.filter(
    (document) => document.outcome === 'PROCESSED',
  ).length;
  return {
    outcome:
      outcome !== 'SUCCESS' && processed > 0 ? 'PARTIAL_FAILURE' : outcome,
    errorCode,
    received: summary.length,
    processed,
    skipped: summary.filter(
      (document) =>
        document.outcome === 'SUPERSEDED' || document.outcome === 'SKIPPED',
    ).length,
    errors: summary.filter((document) => document.outcome === 'FAILED').length,
  };
}
