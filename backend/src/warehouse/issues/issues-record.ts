import { AuditAction, AuditModule, type Prisma } from '@prisma/client';
import type { AuditLogService } from '../../audit/audit-log.service';
import {
  captureIssueHeader,
  captureIssuePosition,
  issueHistorySearch,
} from './issues-history';
import { issueDto, issueInclude } from './issues.model';
import type { IssuePlan } from './issues-plan.service';

export async function recordIssue(
  tx: Prisma.TransactionClient,
  audit: AuditLogService,
  actor: string,
  plan: IssuePlan,
  lineId: bigint | null,
  comment: string | null,
) {
  const snapshot = await captureIssueHeader(tx, actor, lineId, plan);
  const positionSnapshots = plan.positions.map(captureIssuePosition);
  const issue = await tx.warehouseIssue.create({
    data: {
      snapshot,
      searchText: issueHistorySearch(snapshot, positionSnapshots, comment),
      warehouseId: plan.warehouseId,
      type: lineId === null ? 'MANUAL' : 'ISSUE_SHEET',
      issueSheetLineId: lineId,
      issuedByUserId: actor,
      comment: comment,
    },
  });
  await tx.warehouseIssuePosition.createMany({
    data: plan.positions.map((position, index) => ({
      snapshot: positionSnapshots[index],
      issueId: issue.id,
      balanceId: position.balance.id,
      quantity: position.quantity,
    })),
  });
  const dto = issueDto(
    await tx.warehouseIssue.findUniqueOrThrow({
      where: { id: issue.id },
      include: issueInclude,
    }),
  );
  await audit.writeFieldChanges({
    tx,
    userId: actor,
    module: AuditModule.WAREHOUSE,
    action: AuditAction.CREATE,
    entityType: 'warehouse_issue',
    entityStringId: String(issue.id),
    fields: [{ fieldName: 'Выдача со склада', newValue: dto }],
  });
  return { issue, dto };
}
