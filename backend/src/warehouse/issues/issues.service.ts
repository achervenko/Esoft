import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../audit/audit-log.service';
import { WarehouseStockService } from '../stock/stock.service';
import { recordIssue } from './issues-record';
import {
  parseIssue,
  issueRequestHash,
  type IssueInput,
} from './issues.validation';
import { issueConflict } from './issues.model';
import { WarehouseIssuesAccessService } from './issues-access.service';
import {
  WarehouseIssuePlanService,
  type IssuePlan,
} from './issues-plan.service';

@Injectable()
export class WarehouseIssuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly access: WarehouseIssuesAccessService,
    private readonly plans: WarehouseIssuePlanService,
    private readonly stock: WarehouseStockService,
  ) {}
  createIssue(value: unknown, actor: string) {
    return this.run(parseIssue(value), actor);
  }
  private run(input: IssueInput, actor: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.access.assertAccess(tx, actor);
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['warehouse:issue', actor, input.requestKey])}, 0))`;
        const previous = await tx.warehouseIssueRequest.findUnique({
          where: {
            actorUserId_requestKey: {
              actorUserId: actor,
              requestKey: input.requestKey,
            },
          },
        });
        if (previous) {
          if (previous.requestHash !== issueRequestHash(input))
            issueConflict(
              'WAREHOUSE_ISSUE_REQUEST_CONFLICT',
              'Ключ запроса уже использован для другой выдачи.',
            );
          return previous.response;
        }
        const plan = await this.plans.build(tx, input);
        return this.persist(tx, input, actor, plan);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: 15000,
      },
    );
  }
  private async persist(
    tx: Prisma.TransactionClient,
    input: IssueInput,
    actor: string,
    plan: IssuePlan,
  ) {
    const context = { tx, actorUserId: actor };
    for (const position of plan.positions) {
      await this.stock.issueStock(
        context,
        String(plan.itemId),
        String(position.balance.storageLocationId),
        position.quantity,
      );
    }
    const { issue, dto } = await recordIssue(
      tx,
      this.audit,
      actor,
      plan,
      null,
      input.comment,
    );
    // Persist the JSON response so retries do not depend on renamed references or audit retention.
    const response = JSON.parse(JSON.stringify(dto)) as Prisma.InputJsonObject;
    await tx.warehouseIssueRequest.create({
      data: {
        actorUserId: actor,
        requestKey: input.requestKey,
        requestHash: issueRequestHash(input),
        issueId: issue.id,
        response,
      },
    });
    return response;
  }
}
