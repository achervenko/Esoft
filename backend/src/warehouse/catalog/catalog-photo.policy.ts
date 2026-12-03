import { StorageDocumentType } from '@prisma/client';
import type { StorageFileModulePolicy } from '../../storage/storage-file-policy.config';

export const warehouseCatalogPhotoOwner = {
  module: 'warehouse',
  entityType: 'warehouse_item_photo',
};

export const warehouseCatalogPhotoPolicy: StorageFileModulePolicy = {
  documentType: StorageDocumentType.warehouse_item_photo,
  documentRule: {
    allowedExtensions: ['webp'],
    allowedMimeTypes: ['image/webp'],
    maxPixelCount: 1_440_000,
    validateContent: 'image',
  },
  primary: { replacementOrder: 'asc' },
  storedPreview: true,
};
