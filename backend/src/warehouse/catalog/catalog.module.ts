import { WarehouseCatalogUsagePolicy } from './catalog-usage.policy';
import { WarehouseCatalogExternalLinksService } from './catalog-external-links.service';
import { Module, type OnModuleInit } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../../audit/audit.module';
import { WarehouseCatalogController } from './catalog.controller';
import { WarehouseCatalogService } from './catalog.service';
import { ImageProcessingModule } from '../../image-processing/image-processing.module';
import { StorageModule } from '../../storage/storage.module';
import { WarehouseItemPhotoController } from './catalog-photo.controller';
import { WarehouseCatalogPhotoService } from './catalog-photo.service';
import { warehouseCatalogPhotoPolicy } from './catalog-photo.policy';
import { StorageFilePolicyService } from '../../storage/storage-file-policy.service';

@Module({
  imports: [PrismaModule, AuditModule, ImageProcessingModule, StorageModule],
  controllers: [WarehouseCatalogController, WarehouseItemPhotoController],
  providers: [
    WarehouseCatalogPhotoService,
    WarehouseCatalogService,
    WarehouseCatalogExternalLinksService,
    WarehouseCatalogUsagePolicy,
  ],
  exports: [
    WarehouseCatalogService,
    WarehouseCatalogExternalLinksService,
    WarehouseCatalogUsagePolicy,
  ],
})
export class WarehouseCatalogModule implements OnModuleInit {
  constructor(private readonly storagePolicies: StorageFilePolicyService) {}

  onModuleInit() {
    this.storagePolicies.register(warehouseCatalogPhotoPolicy);
  }
}
