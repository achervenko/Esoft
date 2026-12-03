import { IntegrationFailure } from '../../integrations/integration-errors';
import { importScheduledDocumentWindow } from './invoice-schedule-import';

const from = new Date('2026-12-03T08:00:00Z');
const to = new Date('2026-12-03T10:00:00Z');
const format = (date: Date) => date.toISOString().slice(0, 19);
const readWindow = (
  read: Parameters<typeof importScheduledDocumentWindow>[0],
) =>
  importScheduledDocumentWindow(
    read,
    from,
    to,
    format,
    new AbortController().signal,
    async () => {},
  );

it.each(['FAILED', 'PARTIAL_FAILURE'] as const)(
  'reads the second half after document errors in the first half (%s)',
  async (outcome) => {
    const read = jest.fn<
      ReturnType<Parameters<typeof readWindow>[0]>,
      Parameters<Parameters<typeof readWindow>[0]>
    >();
    read
      .mockRejectedValueOnce(
        new IntegrationFailure('ONE_C_INVOICES_RESPONSE_LIMIT', false),
      )
      .mockResolvedValueOnce({
        outcome,
        documents: [
          { id: 'bad', outcome: 'FAILED', code: 'BAD_DOCUMENT' },
          ...(outcome === 'PARTIAL_FAILURE'
            ? [{ id: 'early', outcome: 'PROCESSED' as const }]
            : []),
        ],
      })
      .mockResolvedValueOnce({
        outcome: 'SUCCESS',
        documents: [{ id: 'late', outcome: 'PROCESSED' }],
      });
    await expect(readWindow(read)).resolves.toMatchObject({
      outcome: 'PARTIAL_FAILURE',
      errors: 1,
      errorCode: 'BAD_DOCUMENT',
      processed: outcome === 'FAILED' ? 1 : 2,
    });
    expect(read).toHaveBeenNthCalledWith(3, {
      dateFrom: '2026-12-03T09:00:00',
      dateTo: '2026-12-03T10:00:00',
    });
  },
);

it('stops when loading the first half fails at the transport level', async () => {
  const failure = new IntegrationFailure('INTEGRATION_HTTP_UNAVAILABLE', true);
  const read = jest
    .fn()
    .mockRejectedValueOnce(
      new IntegrationFailure('ONE_C_INVOICES_TIMEOUT', true),
    )
    .mockRejectedValueOnce(failure);
  await expect(readWindow(read)).rejects.toBe(failure);
  expect(read).toHaveBeenCalledTimes(2);
});
