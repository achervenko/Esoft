import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, StorageFile } from '@prisma/client';
import { AuditAction, StorageDocumentType } from '@prisma/client';
import { AuditLogService } from '../audit/audit-log.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  toStorageFileDisplayNameInList,
  toStorageFileDto,
  toStorageFileDtos,
} from './storage-file.mapper';
import {
  isPdfStorageFile,
  isImageStorageFile,
} from './storage-file-names.helper';
import { StorageFilePrimaryService } from './storage-file-primary.service';
import { StorageFilePolicyService } from './storage-file-policy.service';
import { StorageFileUploadService } from './storage-file-upload.service';
import { StorageImagePreviewService } from './storage-image-preview.service';
import { StorageObjectService } from './storage-object.service';
import { StorageOwnerLockService } from './storage-owner-lock.service';
import { StorageOwnerService } from './storage-owner.service';
import { assertStorageFileMutable } from './storage-owner.validation';
import type {
  StorageAuditContext,
  StorageFileDto,
  StorageImagePreviewSize,
  StorageOwnerContext,
  UploadedFileInput,
} from './storage.types';

@Injectable()
export class StorageFileService {
  constructor(
    private readonly auditLog: AuditLogService,
    private readonly objectStorage: StorageObjectService,
    private readonly ownerLock: StorageOwnerLockService,
    private readonly ownerStorage: StorageOwnerService,
    private readonly primaryStorage: StorageFilePrimaryService,
    private readonly imagePreviewStorage: StorageImagePreviewService,
    private readonly prisma: PrismaService,
    private readonly uploadStorage: StorageFileUploadService,
    private readonly policy: StorageFilePolicyService,
  ) {}

  async listFiles(owner: StorageOwnerContext): Promise<StorageFileDto[]> {
    const files = await this.ownerStorage.findActiveFiles(owner);
    return toStorageFileDtos(files);
  }

  async findPrimaryIds(
    owner: Pick<StorageOwnerContext, 'module' | 'entityType'>,
    entityIds: string[],
    documentType: StorageDocumentType,
  ) {
    if (!entityIds.length) return new Map<string, number>();
    const files = await this.prisma.storageFile.findMany({
      where: {
        ownerModule: owner.module,
        ownerEntityType: owner.entityType,
        ownerEntityId: { in: entityIds },
        documentType,
        isPrimary: true,
        deletedAt: null,
      },
      select: { ownerEntityId: true, id: true },
    });
    return new Map(files.map((file) => [file.ownerEntityId, file.id]));
  }

  async hasUploadRequest(owner: StorageOwnerContext, requestKey: string) {
    return !!(await this.prisma.storageFile.findUnique({
      where: {
        ownerModule_ownerEntityType_ownerEntityId_uploadRequestKey: {
          ownerModule: owner.module,
          ownerEntityType: owner.entityType,
          ownerEntityId: owner.entityId,
          uploadRequestKey: requestKey,
        },
      },
      select: { id: true },
    }));
  }

  async uploadFile(params: {
    audit: StorageAuditContext;
    documentType: StorageDocumentType;
    file: UploadedFileInput | undefined;
    owner: StorageOwnerContext;
    preview?: Buffer;
    requestKey?: string;
    userId: string;
  }): Promise<StorageFileDto> {
    return this.uploadStorage.uploadFile(params);
  }

  async getDownload(params: { fileId: number; owner: StorageOwnerContext }) {
    const file = await this.ownerStorage.findActiveFileForOwner(
      params.fileId,
      params.owner,
    );
    const object = await this.objectStorage.getObject(file.objectKey);

    return {
      body: object.body,
      contentLength: object.contentLength,
      contentType: object.contentType || file.mimeType,
      fileName: await this.getActiveDisplayName(file),
    };
  }

  async getPreview(params: {
    fileId: number;
    owner: StorageOwnerContext;
    size?: StorageImagePreviewSize;
    includeDisplayName?: boolean;
  }) {
    const file = await this.ownerStorage.findActiveFileForOwner(
      params.fileId,
      params.owner,
    );

    if (!isPdfStorageFile(file) && !isImageStorageFile(file)) {
      throw new BadRequestException(
        'Превью доступно только для PDF и изображений.',
      );
    }

    const isOptimizedImagePreview = Boolean(
      params.size && isImageStorageFile(file),
    );
    const object =
      isOptimizedImagePreview &&
      this.policy.usesStoredPreview(file.documentType)
        ? await this.objectStorage.getObject(`${file.objectKey}.preview.webp`)
        : isOptimizedImagePreview && params.size
          ? await this.imagePreviewStorage.getPreview(file, params.size)
          : await this.objectStorage.getObject(file.objectKey);

    return {
      body: object.body,
      contentLength: object.contentLength,
      contentType: isOptimizedImagePreview
        ? 'image/webp'
        : isPdfStorageFile(file)
          ? 'application/pdf'
          : file.mimeType,
      fileName:
        params.includeDisplayName === false
          ? file.originalName
          : await this.getActiveDisplayName(file),
      isOptimizedImagePreview,
    };
  }

  async setPrimaryFile(params: {
    audit: StorageAuditContext;
    fileId: number;
    owner: StorageOwnerContext;
    userId?: string | null;
  }) {
    return this.primaryStorage.setPrimaryFile(params);
  }

  async softDeleteFile(params: {
    audit: StorageAuditContext;
    fileId: number;
    owner: StorageOwnerContext;
    userId?: string | null;
  }) {
    const deletedFile = await this.prisma.$transaction(async (tx) => {
      await this.ownerLock.lock(tx, params.owner);

      const file = await tx.storageFile.findFirst({
        where: {
          deletedAt: null,
          id: params.fileId,
          ownerEntityId: params.owner.entityId,
          ownerEntityType: params.owner.entityType,
          ownerModule: params.owner.module,
        },
      });

      if (!file) {
        throw new NotFoundException('Файл не найден.');
      }
      assertStorageFileMutable(file);

      const activeFiles = await tx.storageFile.findMany({
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        where: {
          deletedAt: null,
          ownerEntityId: params.owner.entityId,
          ownerEntityType: params.owner.entityType,
          ownerModule: params.owner.module,
        },
      });
      const displayName = toStorageFileDisplayNameInList(file, activeFiles);

      const nextDeletedFile = await tx.storageFile.update({
        data: {
          deletedAt: new Date(),
        },
        where: {
          id: file.id,
        },
      });

      await this.primaryStorage.assignNextPrimaryAfterDelete(tx, file);

      await this.writeAudit(
        {
          action: AuditAction.FILE_DELETE,
          audit: params.audit,
          newValue: null,
          oldValue: displayName,
          owner: params.owner,
          userId: params.userId,
        },
        tx,
      );

      return nextDeletedFile;
    });

    return toStorageFileDto(deletedFile);
  }

  private writeAudit(
    params: {
      action: AuditAction;
      audit: StorageAuditContext;
      newValue: string | null;
      oldValue: string | null;
      owner: StorageOwnerContext;
      userId?: string | null;
    },
    tx?: Prisma.TransactionClient,
  ) {
    return this.auditLog.writeFieldChanges({
      action: params.action,
      entityId: params.owner.auditEntityId,
      entityStringId: params.owner.entityId,
      entityType: params.owner.entityType,
      fields: [
        {
          fieldName: 'Файл',
          newValue: params.newValue,
          oldValue: params.oldValue,
        },
      ],
      module: params.audit.actionModule,
      tx,
      userId: params.userId,
    });
  }

  private async getActiveDisplayName(file: StorageFile) {
    const activeFiles = await this.ownerStorage.findActiveFiles({
      entityId: file.ownerEntityId,
      entityType: file.ownerEntityType,
      module: file.ownerModule,
    });

    return toStorageFileDisplayNameInList(file, activeFiles);
  }
}
