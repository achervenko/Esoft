import type { Prisma } from '@prisma/client';
import { stockError } from '../stock/stock.errors';

export async function assertOutsideAssembly(
  tx: Prisma.TransactionClient,
  locationIds: bigint[],
) {
  const assembly = await tx.warehouseStorageLocation.findFirst({
    where: { id: { in: locationIds }, purpose: 'ASSEMBLY' },
    select: { id: true },
  });
  if (assembly)
    stockError(
      409,
      'WAREHOUSE_RESERVATION_ASSEMBLY_LOCATION',
      'Резерв в зоне сборки нельзя изменить. Сначала верните товар на полку через лист сборки.',
      { locationId: String(assembly.id) },
    );
}
