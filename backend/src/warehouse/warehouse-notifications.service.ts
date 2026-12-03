import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { hasPermission, type Permission } from '../auth/permission-policy';
import { NotificationsService } from '../notifications/notifications.service';
import { CLOSED_ORDER_STATUS } from '../orders/orders.constants';

@Injectable()
export class WarehouseNotificationsService {
  constructor(private readonly notifications: NotificationsService) {}

  private async recipients(
    tx: Prisma.TransactionClient,
    permission: Permission,
  ) {
    const users = await tx.user.findMany({
      where: { OR: [{ banned: false }, { banned: null }] },
      select: { id: true, role: true },
    });
    return users
      .filter(({ role }) => hasPermission(role, permission))
      .map(({ id }) => id);
  }

  async issueSheetChangedAfterIssue(
    tx: Prisma.TransactionClient,
    sheet: { id: bigint; name: string },
    revision: string,
    canceled: boolean,
  ) {
    const type = 'warehouse.issue-sheet.changed-after-issue';
    const eventKey = `${type}:${sheet.id}:${revision}`;
    if (
      await tx.notification.findUnique({
        where: { eventKey },
        select: { id: true },
      })
    )
      return;
    const recipientIds = await this.recipients(
      tx,
      'warehouse.issue-sheets.manage',
    );
    if (!recipientIds.length) return;
    await this.notifications.create(
      {
        eventKey,
        type,
        title: '1С обновила лист после выдачи',
        body: `1С ${canceled ? 'отменила' : 'изменила'} лист сборки №${sheet.name} после выдачи. В ESoft сохранены лист и фактическая выдача.`,
        targetPath: `#/warehouse/issue-sheets/${sheet.id}`,
        occurredAt: new Date(),
        recipientIds,
      },
      tx,
    );
  }

  async receipt(tx: Prisma.TransactionClient, id: bigint, initial = false) {
    const receipt = await tx.warehouseReceipt.findUniqueOrThrow({
      where: { id },
      select: {
        source: true,
        status: true,
        conflict: true,
        documentNumber: true,
        receivedAt: true,
      },
    });
    if (receipt.source !== 'ONE_C') return;
    const targetPath = `#/warehouse/receipts/${id}`;
    const number = receipt.documentNumber ?? String(id);
    const awaiting = receipt.status === 'RECEIVED' && !receipt.conflict;
    const arrivalKey = `warehouse.receipt.created:${id}`;
    const knownArrival =
      initial &&
      awaiting &&
      (await tx.notification.findFirst({
        where: { OR: [{ actionKey: arrivalKey }, { eventKey: arrivalKey }] },
        select: { id: true },
      }));
    if (!awaiting || (initial && !knownArrival)) {
      await this.notifications.setAction(
        tx,
        arrivalKey,
        awaiting
          ? {
              type: 'warehouse.receipt.created',
              title: 'Новый приход из 1С',
              body: `Получен приход №${number}. Требуется разместить товар на складе.`,
              targetPath,
              occurredAt: receipt.receivedAt,
              recipientIds: await this.recipients(
                tx,
                'warehouse.receipts.place',
              ),
            }
          : null,
      );
    }
    await this.notifications.setAction(
      tx,
      `warehouse.receipt.conflict:${id}`,
      receipt.conflict
        ? {
            type: 'warehouse.receipt.conflict',
            title: 'Конфликт прихода 1С',
            body: `Приход №${number} требует решения.`,
            targetPath,
            occurredAt: receipt.receivedAt,
            recipientIds: await this.recipients(
              tx,
              'warehouse.receipts.resolve',
            ),
          }
        : null,
    );
  }

  async order(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`
      SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'warehouse-order-notification:' + id}, 0))
    `;
    const order = await tx.customerOrder.findFirst({
      where: { id, status: CLOSED_ORDER_STATUS },
      select: { number: true },
    });
    const pending =
      order &&
      (await tx.warehouseReservation.findFirst({
        where: { orderId: id, quantity: { gt: 0 } },
        select: { id: true },
      }));
    const targetPath = `#/warehouse/reservations?orderId=${id}`;
    const actionKey = `warehouse.order.reserved:${id}`;
    await tx.notification.updateMany({
      where: { actionKey, resolvedAt: null, targetPath: `#/orders/${id}` },
      data: { resolvedAt: new Date() },
    });
    await this.notifications.setAction(
      tx,
      actionKey,
      pending
        ? {
            type: 'warehouse.order.reserved',
            title: 'По закрытому заказу осталась потребность',
            body: `Заказ №${order?.number ?? id} закрыт. Проверьте закреплённый товар и необеспеченную потребность.`,
            targetPath,
            occurredAt: new Date(),
            recipientIds: await this.recipients(
              tx,
              'warehouse.reservations.decrease',
            ),
          }
        : null,
    );
  }
}
