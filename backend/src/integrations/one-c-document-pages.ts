import { setTimeout as delay } from 'node:timers/promises';
import type { IntegrationHttpClient } from './integration.contracts';
import { IntegrationFailure } from './integration-errors';
import {
  assertNewInvoiceId,
  invoiceResponseLimit,
  isInvoiceSelectionComplete,
  MAX_INVOICE_PAGES,
  validateInvoicePageProgress,
  validateInvoicePeriod,
} from './one-c-document-pages.validation';

const MAX_ATTEMPTS = 3;
const RETRYABLE_HTTP_CODES = new Set([
  'INTEGRATION_HTTP_TIMEOUT',
  'INTEGRATION_HTTP_UNAVAILABLE',
  'INTEGRATION_HTTP_408',
  'INTEGRATION_HTTP_502',
  'INTEGRATION_HTTP_503',
  'INTEGRATION_HTTP_504',
]);

function checkCancellation(
  deadline: AbortSignal,
  timeoutCode: string,
  external?: AbortSignal,
) {
  if (external?.aborted)
    throw new IntegrationFailure('INTEGRATION_HTTP_ABORTED', false);
  if (deadline.aborted) throw new IntegrationFailure(timeoutCode, true);
}

async function fetchPage(
  client: IntegrationHttpClient,
  path: string,
  deadline: AbortSignal,
  timeoutCode: string,
  external?: AbortSignal,
) {
  const signal = external ? AbortSignal.any([external, deadline]) : deadline;
  for (let attempt = 1; ; attempt++) {
    checkCancellation(deadline, timeoutCode, external);
    try {
      const response = await client.getJson(path, signal);
      checkCancellation(deadline, timeoutCode, external);
      return response;
    } catch (error) {
      checkCancellation(deadline, timeoutCode, external);
      if (
        attempt >= MAX_ATTEMPTS ||
        !(error instanceof IntegrationFailure) ||
        !error.retryable ||
        !RETRYABLE_HTTP_CODES.has(error.code)
      )
        throw error;
    }
    try {
      await delay(attempt * 200, undefined, { signal });
    } catch (error) {
      checkCancellation(deadline, timeoutCode, external);
      throw error;
    }
  }
}

export async function readOneCDocumentPages<T extends { id: string }>(
  client: IntegrationHttpClient,
  period: { dateFrom: string; dateTo: string },
  options: {
    resource: 'invoices' | 'sheets';
    timeoutCode: string;
    parse(
      raw: unknown,
      expectedStart: number,
    ): { total: number; documents: T[] };
  },
  signal?: AbortSignal,
) {
  const { dateFrom, dateTo } = period;
  validateInvoicePeriod(dateFrom, dateTo);
  const deadline = AbortSignal.timeout(45_000);
  const documents = new Map<string, T>();
  let total: number | undefined;

  for (let page = 0; page < MAX_INVOICE_PAGES; page++) {
    const start = documents.size + 1;
    const query = new URLSearchParams({
      dateFrom,
      dateTo,
      start: String(start),
    });
    const raw = await fetchPage(
      client,
      options.resource + '?' + query.toString(),
      deadline,
      options.timeoutCode,
      signal,
    );
    const response = options.parse(raw, start);
    validateInvoicePageProgress(
      { total: response.total, data: response.documents },
      documents.size,
      total,
    );
    total = response.total;
    for (const document of response.documents) {
      assertNewInvoiceId(document.id, documents);
      documents.set(document.id, document);
    }
    if (isInvoiceSelectionComplete(documents.size, total))
      return [...documents.values()];
  }
  invoiceResponseLimit();
}
