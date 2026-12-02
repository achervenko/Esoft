import {
  parseOneCIssueSheetDocument,
  parseOneCIssueSheetPage,
} from './one-c-issue-sheets';
import { randomUUID } from 'node:crypto';
import { readOneCDocumentPages } from '../../integrations/one-c-document-pages';

const document = {
  number: '000000176',
  date: '2026-11-16T16:43:03',
  status: 'POSTED',
  id: 'a43d09a4-e1c3-11f1-9608-40a8f031fdf3',
  lines: [
    {
      row_no: 1,
      warehouse_name: 'СКЛАД ЗАПЧАСТИ СЕРВИС',
      warehouse_id: 'c9570676-ec8e-11f0-9d39-e0071bf68d7b',
      item_id: 'fc48779a-3ca8-11f1-9d3b-e0071bf68d7b',
      item_article: 'HWLLCD-WRV-204-MK2,5',
      item_name: 'Датчик положения золотника для компрессора HOWDEN',
      item_unit: 'шт',
      item_type: 'Товар',
      quantity: 1,
      order_id: '8f1aeba7-3ca9-11f1-9d3b-e0071bf68d7b',
      order_number: '0000-000549',
      order_date: '2026-04-20T14:10:38',
    },
  ],
};
const page = { data: [document], Start_number: 1, Total_number: 1 };

it('reads the next sheets page with start=51', async () => {
  const getJson = jest
    .fn()
    .mockResolvedValueOnce({
      Start_number: 1,
      Total_number: 51,
      data: Array.from({ length: 50 }, () => ({
        ...document,
        id: randomUUID(),
      })),
    })
    .mockResolvedValueOnce({ ...page, Start_number: 51, Total_number: 51 });
  const documents = await readOneCDocumentPages(
    { getJson },
    { dateFrom: '2026-11-23T07:00:00', dateTo: '2026-11-23T23:59:59' },
    {
      resource: 'sheets',
      timeoutCode: 'ONE_C_ISSUE_SHEETS_TIMEOUT',
      parse: parseOneCIssueSheetPage,
    },
  );
  expect(documents).toHaveLength(51);
  expect(getJson).toHaveBeenLastCalledWith(
    expect.stringMatching(/^sheets\?.*&start=51$/),
    expect.any(AbortSignal),
  );
});

it('parses the 1C sample and preserves document and order numbers', () => {
  expect(parseOneCIssueSheetPage(page, 1).documents[0].raw).toEqual(document);
  expect(parseOneCIssueSheetDocument(document)).toMatchObject({
    id: document.id,
    number: '000000176',
    status: 'POSTED',
    lines: [
      {
        rowNumber: 1,
        quantity: '1',
        orderId: document.lines[0].order_id,
        orderNumber: '0000-000549',
      },
    ],
  });
});

it('checks the page offset and leaves malformed documents available for archiving', () => {
  expect(() => parseOneCIssueSheetPage(page, 2)).toThrow();
  const invalid = {
    ...document,
    lines: [...document.lines, ...document.lines],
  };
  expect(
    parseOneCIssueSheetPage({ ...page, data: [invalid] }, 1).documents[0].raw,
  ).toEqual(invalid);
  expect(() => parseOneCIssueSheetDocument(invalid)).toThrow(
    'ONE_C_ISSUE_SHEETS_RESPONSE_INVALID',
  );
});

it('preserves repeated component positions and calculates quantities per sheet', () => {
  const component = { ...document.lines[0], quantity_per_kit: 1.5 };
  const input = {
    ...document,
    lines: [
      {
        ...document.lines[0],
        quantity: 2,
        assembly: {
          id: randomUUID(),
          number: '0000-000043',
          date: document.date,
          components: [component, component],
        },
      },
    ],
  };
  expect(
    parseOneCIssueSheetDocument(input).lines[0].assembly?.components,
  ).toMatchObject([
    { itemId: component.item_id, quantityPerKit: '1.5', quantity: '3' },
    { itemId: component.item_id, quantityPerKit: '1.5', quantity: '3' },
  ]);
  component.quantity_per_kit = 0.0001;
  expect(() => parseOneCIssueSheetDocument(input)).toThrow(
    'ONE_C_ISSUE_SHEETS_RESPONSE_INVALID',
  );
});
