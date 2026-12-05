jest.mock('@thallesp/nestjs-better-auth', () => {
  const common =
    jest.requireActual<typeof import('@nestjs/common')>('@nestjs/common');
  return {
    Session: common.createParamDecorator(
      (_data: unknown, ctx: import('@nestjs/common').ExecutionContext) =>
        ctx.switchToHttp().getRequest<{ session: unknown }>().session,
    ),
  };
});
import { METHOD_METADATA } from '@nestjs/common/constants';
import {
  createPermissionsHttpFixture,
  type HttpOperation,
} from '../../auth/permissions-http.fixture';
import { REQUIRED_PERMISSION } from '../../auth/require-permission';
import { WarehouseIssueSheetsController } from './issue-sheets.controller';
import { WarehouseIssueSheetPickingService } from './issue-sheets-picking.service';
import { WarehouseIssueSheetReturnService } from './issue-sheets-return.service';
import { WarehouseIssueSheetCreditService } from './issue-sheets-credit.service';
import { WarehouseIssueSheetsService } from './issue-sheets.service';
import { WarehouseIssueSheetsQueryService } from './issue-sheets-query.service';

const root = '/api/warehouse/issue-sheets';
const totalsVersion = 'a'.repeat(64);
const operations: HttpOperation[] = [
  { method: 'GET', path: root },
  { method: 'GET', path: root + '/1' },
  { method: 'GET', path: root + '/1/lines' },
  { method: 'GET', path: root + '/1/totals' },
  { method: 'POST', path: root },
  { method: 'POST', path: root + '/1/lines' },
  { method: 'POST', path: root + '/1/lines/1/pick' },
  { method: 'POST', path: root + '/1/lines/1/return' },
  { method: 'POST', path: root + '/1/lines/1/credit' },
  { method: 'PATCH', path: root + '/1/lines/1' },
  { method: 'DELETE', path: root + '/1/lines/1' },
  ...['ready', 'finalize', 'cancel', 'restore-orders'].map((action) => ({
    method: 'POST',
    path: root + '/1/' + action,
    body: action === 'finalize' ? { version: totalsVersion } : {},
  })),
];
describe('IssueSheets permissions', () => {
  let http: Awaited<ReturnType<typeof createPermissionsHttpFixture>>;
  const sheets = Object.fromEntries(
    [
      'create',
      'addLine',
      'updateLine',
      'removeLine',
      'markReady',
      'restoreOrders',
      'finalize',
      'cancel',
    ].map((key) => [key, jest.fn().mockResolvedValue({})]),
  );
  const queries = {
    list: jest.fn().mockResolvedValue({}),
    findOne: jest.fn().mockResolvedValue({}),
    lines: jest.fn().mockResolvedValue({}),
    totals: jest.fn().mockResolvedValue({}),
  };
  beforeAll(async () => {
    http = await createPermissionsHttpFixture({
      controllers: [WarehouseIssueSheetsController],
      providers: [
        { provide: WarehouseIssueSheetsService, useValue: sheets },
        { provide: WarehouseIssueSheetsQueryService, useValue: queries },
        {
          provide: WarehouseIssueSheetCreditService,
          useValue: { credit: jest.fn().mockResolvedValue({}) },
        },
        {
          provide: WarehouseIssueSheetReturnService,
          useValue: { returnToShelf: jest.fn().mockResolvedValue({}) },
        },
        {
          provide: WarehouseIssueSheetPickingService,
          useValue: { pick: jest.fn().mockResolvedValue({}) },
        },
      ],
    });
    http.modules.push('warehouse');
  });
  afterAll(async () => {
    await http?.app.close();
  });
  beforeEach(() => jest.clearAllMocks());
  it('declares an explicit permission for every handler', () => {
    const handlers = Object.getOwnPropertyNames(
      WarehouseIssueSheetsController.prototype,
    )
      .map(
        (name) =>
          Object.getOwnPropertyDescriptor(
            WarehouseIssueSheetsController.prototype,
            name,
          )?.value as unknown,
      )
      .filter(
        (handler): handler is (...args: unknown[]) => unknown =>
          typeof handler === 'function' &&
          Reflect.hasMetadata(METHOD_METADATA, handler),
      );
    expect(handlers).toHaveLength(operations.length);
    for (const handler of handlers)
      expect(Reflect.getMetadata(REQUIRED_PERMISSION, handler)).toBe(
        'warehouse.issue-sheets.manage',
      );
  });
  it.each(['admin', 'storekeeper', 'engineer,storekeeper'])(
    'allows authorized role %s',
    async (role) => {
      for (const operation of operations)
        expect((await http.request(operation, role)).status).toBeLessThan(300);
    },
  );
  it.each([
    'engineer',
    'ppe_specialist',
    'accounting_specialist',
    'operator',
    'unknown',
  ])('rejects unauthorized role %s before service invocation', async (role) => {
    for (const operation of operations)
      expect((await http.request(operation, role)).status).toBe(403);
    for (const mock of [...Object.values(sheets), ...Object.values(queries)])
      expect(mock).not.toHaveBeenCalled();
  });
  it('requires an authenticated session', async () => {
    expect((await http.request(operations[0])).status).toBe(401);
  });
  it('does not accept a client-specified final status', async () => {
    expect(
      (
        await http.request(
          {
            method: 'POST',
            path: root + '/1/finalize',
            body: { status: 'PROCESSED' },
          },
          'admin',
        )
      ).status,
    ).toBe(400);
    expect(sheets.finalize).not.toHaveBeenCalled();
  });
  it('requires a totals version before calling the issue command', async () => {
    const path = root + '/1/finalize';
    expect(
      (await http.request({ method: 'POST', path, body: {} }, 'admin')).status,
    ).toBe(400);
    expect(sheets.finalize).not.toHaveBeenCalled();
    expect(
      (
        await http.request(
          { method: 'POST', path, body: { version: totalsVersion } },
          'admin',
        )
      ).status,
    ).toBe(201);
    expect(sheets.finalize).toHaveBeenCalledWith(
      '1',
      expect.any(String),
      totalsVersion,
    );
  });
});
