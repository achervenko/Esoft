import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { AuditModule, StorageDocumentType } from '@prisma/client';
import { buffer } from 'node:stream/consumers';
import { ImageProcessingService } from '../../image-processing/image-processing.service';
import { StorageFileService } from '../../storage/storage-file.service';
import { StorageObjectService } from '../../storage/storage-object.service';
import type {
  StorageOwnerContext,
  UploadedFileInput,
} from '../../storage/storage.types';
import { warehouseCatalogPhotoOwner } from './catalog-photo.policy';

export const catalogPhotoLimit = 10 * 1024 * 1024;
export const legacyCatalogPhotoRequestKey =
  '00000000-0000-4000-8000-000000000001';
const constraints = {
  maxFileSizeBytes: catalogPhotoLimit,
  maxPixelCount: 40_000_000,
  minShortSidePx: 1,
};
export const catalogPhotoAudit = { actionModule: AuditModule.WAREHOUSE };

@Injectable()
export class WarehouseCatalogPhotoService {
  private readonly logger = new Logger(WarehouseCatalogPhotoService.name);

  constructor(
    private readonly files: StorageFileService,
    private readonly images: ImageProcessingService,
    private readonly objects: StorageObjectService,
  ) {}

  findPrimaryIds(itemIds: string[]) {
    return this.files.findPrimaryIds(
      warehouseCatalogPhotoOwner,
      itemIds,
      StorageDocumentType.warehouse_item_photo,
    );
  }

  async upload(
    owner: StorageOwnerContext,
    file: UploadedFileInput | undefined,
    requestKey: string,
    userId: string,
  ) {
    const [image] = await this.images.createWebpVersions({
      file,
      constraints,
      centerSquare: true,
      versions: [
        {
          size: 'full',
          width: 1200,
          quality: 87,
        },
      ],
    });
    const full = {
      buffer: image.buffer,
      mimetype: image.contentType,
      originalname:
        (file?.originalname ?? 'Фото').replace(/\.[^.]+$/, '') + '.webp',
      size: image.buffer.length,
    };
    const [preview] = await this.images.createWebpVersions({
      file: full,
      constraints,
      versions: [
        { size: 'preview', width: 256, quality: 70, withoutEnlargement: false },
      ],
    });
    return this.files.uploadFile({
      owner,
      audit: catalogPhotoAudit,
      documentType: StorageDocumentType.warehouse_item_photo,
      file: full,
      preview: preview.buffer,
      requestKey,
      userId,
    });
  }

  async importLegacy(owner: StorageOwnerContext, userId: string) {
    if (await this.files.hasUploadRequest(owner, legacyCatalogPhotoRequestKey))
      return;
    const key = `warehouse/items/${owner.entityId}/photo.webp`;
    const photo = await this.objects.getObjectOrNull(key);
    if (!photo) return;
    const bytes = await buffer(photo.body);
    try {
      await this.upload(
        owner,
        {
          buffer: bytes,
          size: bytes.length,
          originalname: 'Фото.webp',
          mimetype: 'image/webp',
        },
        legacyCatalogPhotoRequestKey,
        userId,
      );
    } catch (error) {
      if (
        !(error instanceof ConflictException) ||
        !(await this.files.hasUploadRequest(
          owner,
          legacyCatalogPhotoRequestKey,
        ))
      )
        throw error;
    }
    await this.objects
      .deleteObject(key)
      .catch((error: unknown) =>
        this.logger.warn(
          `Could not remove migrated photo ${key}: ${String(error)}`,
        ),
      );
  }
}
