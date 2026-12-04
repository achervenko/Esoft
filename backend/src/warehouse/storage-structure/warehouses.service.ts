import {
  warehouseSelect as select,
  warehouseDto as dto,
} from './storage-structure.dto';
import { warehouseNotFound as missing } from './storage-structure.policy';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { syncWarehouseAssemblyLocation } from './warehouse-assembly-location';
import {
  AuditAction,
  AuditModule,
  Prisma,
  type Warehouse,
} from '@prisma/client';
import { AuditLogService } from '../../audit/audit-log.service';
import { hasPermission } from '../../auth/permission-policy';
import { PrismaService } from '../../prisma/prisma.service';
import {
  parseLocationId,
  parseLocationQuery,
  parseStorageEntry,
} from './storage-locations.validation';

function isWarehouseNameUniqueViolation(
  error: Prisma.PrismaClientKnownRequestError,
) {
  const meta = error.meta;
  if (meta?.modelName !== undefined && meta.modelName !== 'Warehouse')
    return false;
  const constraintName = 'uq_warehouses_name';
  const isNameField = (fields: unknown) =>
    meta?.modelName === 'Warehouse' &&
    Array.isArray(fields) &&
    fields.length === 1 &&
    fields[0] === 'name';
  if (meta?.target === constraintName || isNameField(meta?.target)) return true;
  const adapter: unknown = meta?.driverAdapterError;
  if (!adapter || typeof adapter !== 'object' || !('cause' in adapter))
    return false;
  const cause: unknown = adapter.cause;
  if (
    !cause ||
    typeof cause !== 'object' ||
    !('kind' in cause) ||
    cause.kind !== 'UniqueConstraintViolation' ||
    !('originalCode' in cause) ||
    cause.originalCode !== '23505' ||
    !('constraint' in cause)
  )
    return false;
  const constraint: unknown = cause.constraint;
  return (
    !!constraint &&
    typeof constraint === 'object' &&
    (('index' in constraint && constraint.index === constraintName) ||
      ('fields' in constraint && isNameField(constraint.fields)))
  );
}

@Injectable()
export class WarehousesService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async onApplicationBootstrap() {
    const missingZones = await this.prisma.warehouse.findMany({
      where: {
        isActive: true,
        storageLocations: { none: { purpose: 'ASSEMBLY', isActive: true } },
      },
      select: { id: true },
    });
    for (const { id } of missingZones)
      await this.prisma.$transaction(async (tx) => {
        const [warehouse] = await tx.$queryRaw<{ is_active: boolean }[]>`
          SELECT is_active FROM warehouses WHERE id = ${id} FOR UPDATE
        `;
        if (warehouse?.is_active)
          await syncWarehouseAssemblyLocation(tx, id, true);
      });
  }

  async list(value: unknown) {
    const { search, isActive, page, limit, offset, sortBy, sortOrder } =
      parseLocationQuery(value);
    const q = search?.replace(/[\\%_]/g, '\\$&');
    const where: Prisma.WarehouseWhereInput = {
      ...(isActive === undefined ? {} : { isActive }),
      ...(q
        ? {
            OR: ['name'].map((key) => ({
              [key]: { contains: q, mode: 'insensitive' },
            })),
          }
        : {}),
    };
    return this.prisma.$transaction(
      async (tx) => {
        const items = await tx.warehouse.findMany({
          where,
          select,
          skip: offset,
          take: limit,
          orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
        });
        const total = await tx.warehouse.count({ where });
        return { items: items.map(dto), total, page, limit };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async findOne(value: string) {
    const row = await this.prisma.warehouse.findUnique({
      where: { id: parseLocationId(value) },
      select,
    });
    if (!row) missing();
    return dto(row);
  }
  create(value: unknown, actor: string) {
    const data = parseStorageEntry(value, true) as Prisma.WarehouseCreateInput;
    return this.mutate(actor, async (tx) => {
      await tx.$queryRaw`SELECT id FROM warehouses WHERE name = ${data.name} FOR UPDATE`;
      const previous = await tx.warehouse.findUnique({
        where: { name: data.name },
        select,
      });
      if (previous?.isActive || (previous && data.isActive === false))
        throw new ConflictException({
          code: 'WAREHOUSE_NAME_CONFLICT',
          message: 'Склад с таким названием уже существует.',
        });
      const row = previous
        ? await tx.warehouse.update({
            where: { id: previous.id },
            data: { name: data.name, isActive: true },
            select,
          })
        : await tx.warehouse.create({ data, select });
      await syncWarehouseAssemblyLocation(tx, row.id, row.isActive);
      await this.writeAudit(tx, actor, previous, row);
      return dto(row);
    });
  }
  update(value: string, body: unknown, actor: string) {
    const id = parseLocationId(value);
    const data = parseStorageEntry(body);
    return this.mutate(actor, async (tx) => {
      await tx.$queryRaw`SELECT id FROM warehouses WHERE id = ${id} FOR UPDATE`;
      const previous = await tx.warehouse.findUnique({ where: { id }, select });
      if (!previous) missing();
      // Locations acquire parent SHARE before creation/activation, so this check cannot race.
      if (
        data.isActive === false &&
        (await tx.warehouseStorageLocation.count({
          where: { warehouseId: id, isActive: true, purpose: 'STANDARD' },
        }))
      )
        throw new ConflictException({
          code: 'WAREHOUSE_HAS_ACTIVE_LOCATIONS',
          message: 'Сначала деактивируйте места хранения этого склада.',
        });
      const row = await tx.warehouse.update({ where: { id }, data, select });
      if (data.isActive !== undefined)
        await syncWarehouseAssemblyLocation(tx, id, row.isActive);
      await this.writeAudit(tx, actor, previous, row);
      return dto(row);
    });
  }
  private async mutate<T>(
    actor: string,
    action: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (typeof actor !== 'string' || !actor) throw new ForbiddenException();
        const [user] = await tx.$queryRaw<
          { role: string | null; banned: boolean | null }[]
        >`SELECT role, banned FROM "user" WHERE id = ${actor} FOR SHARE`;
        if (
          !user ||
          user.banned ||
          !hasPermission(user.role, 'warehouse.storage-locations.manage')
        )
          throw new ForbiddenException();
        return action(tx);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        isWarehouseNameUniqueViolation(error)
      )
        throw new ConflictException({
          code: 'WAREHOUSE_NAME_CONFLICT',
          message: 'Склад с таким названием уже существует.',
        });
      throw error;
    }
  }
  private writeAudit(
    tx: Prisma.TransactionClient,
    userId: string,
    before: Warehouse | null,
    after: Warehouse,
  ) {
    const labels = {
      name: 'Наименование',
      isActive: 'Активность',
    };
    return this.audit.writeFieldChanges({
      tx,
      userId,
      module: AuditModule.WAREHOUSE,
      entityType: 'warehouse',
      entityStringId: String(after.id),
      action: before ? AuditAction.UPDATE : AuditAction.CREATE,
      fields: (Object.keys(labels) as (keyof typeof labels)[])
        .filter((key) => !before || before[key] !== after[key])
        .map((key) => ({
          fieldName: labels[key],
          oldValue: before?.[key],
          newValue: after[key],
        })),
    });
  }
}
