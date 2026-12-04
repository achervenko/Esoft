import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

// The caller holds the warehouse row lock, or just created the warehouse.
export async function syncWarehouseAssemblyLocation(
  tx: Prisma.TransactionClient,
  warehouseId: bigint,
  isActive: boolean,
) {
  const existing = await tx.warehouseStorageLocation.findFirst({
    where: { warehouseId, purpose: 'ASSEMBLY' },
    select: { id: true, isActive: true },
  });
  if (existing) {
    if (existing.isActive === isActive) return;
    if (
      !isActive &&
      (await tx.warehouseBalance.findFirst({
        where: { storageLocationId: existing.id, quantity: { gt: 0 } },
        select: { id: true },
      }))
    )
      throw new ConflictException({
        code: 'WAREHOUSE_ASSEMBLY_OCCUPIED',
        message: 'Сначала освободите зону сборки через листы сборки.',
      });
    await tx.warehouseStorageLocation.update({
      where: { id: existing.id },
      data: { isActive },
    });
    return;
  }
  const base = 'Сборка';
  const names = await tx.warehouseStorageLocation.findMany({
    where: { warehouseId, name: { startsWith: base } },
    select: { name: true },
  });
  const used = new Set(names.map(({ name }) => name));
  let name = base;
  for (let suffix = 2; used.has(name); suffix++) name = `${base} ${suffix}`;
  await tx.warehouseStorageLocation.create({
    data: { warehouseId, name, purpose: 'ASSEMBLY', isActive },
  });
}
