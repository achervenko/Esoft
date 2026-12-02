import type { IntegrationHttpClient } from '../../integrations/integration.contracts';
import { readOneCDocumentPages } from '../../integrations/one-c-document-pages';
import { invoiceSnapshot } from './one-c-invoice-snapshot';
import { validateInvoicePage } from '../../integrations/one-c-document-pages.validation';

export function readOneCInvoices(
  client: IntegrationHttpClient,
  period: { dateFrom: string; dateTo: string },
  signal?: AbortSignal,
) {
  return readOneCDocumentPages(
    client,
    period,
    {
      resource: 'invoices',
      timeoutCode: 'ONE_C_INVOICES_TIMEOUT',
      parse(raw, start) {
        const page = validateInvoicePage(raw, start);
        return { total: page.total, documents: page.data.map(invoiceSnapshot) };
      },
    },
    signal,
  );
}
