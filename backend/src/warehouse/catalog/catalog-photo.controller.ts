import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Session, type UserSession } from '@thallesp/nestjs-better-auth';
import type { Response } from 'express';
import { ParsePositiveIntPipe } from '../../application/pipes/parse-positive-int.pipe';
import type { Auth } from '../../auth/auth.config';
import { RequirePermission } from '../../auth/require-permission';
import { StorageFileService } from '../../storage/storage-file.service';
import type { UploadedFileInput } from '../../storage/storage.types';
import { WAREHOUSE_PERMISSIONS } from '../warehouse.permissions';
import {
  catalogPhotoAudit,
  catalogPhotoLimit,
  legacyCatalogPhotoRequestKey,
  WarehouseCatalogPhotoService,
} from './catalog-photo.service';
import { WarehouseCatalogService } from './catalog.service';
import { warehouseCatalogPhotoOwner } from './catalog-photo.policy';
import { parseWarehouseId } from './catalog.validation';

@Controller('api/warehouse/items/:id/photos')
export class WarehouseItemPhotoController {
  constructor(
    private readonly catalog: WarehouseCatalogService,
    private readonly photos: WarehouseCatalogPhotoService,
    private readonly files: StorageFileService,
  ) {}

  @Get()
  @RequirePermission(WAREHOUSE_PERMISSIONS.CATALOG_MANAGE)
  async list(@Param('id') id: string, @Session() session: UserSession<Auth>) {
    const owner = await this.owner(id);
    await this.photos.importLegacy(owner, session.user.id);
    return this.files.listFiles(owner);
  }

  @Post()
  @RequirePermission(WAREHOUSE_PERMISSIONS.CATALOG_MANAGE)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: catalogPhotoLimit } }),
  )
  async upload(
    @Param('id') id: string,
    @UploadedFile() file: UploadedFileInput | undefined,
    @Session() session: UserSession<Auth>,
    @Body('requestKey', new ParseUUIDPipe({ version: '4' })) requestKey: string,
  ) {
    if (requestKey === legacyCatalogPhotoRequestKey)
      throw new BadRequestException('Недопустимый ключ загрузки.');
    const owner = await this.owner(id);
    await this.photos.importLegacy(owner, session.user.id);
    return this.photos.upload(owner, file, requestKey, session.user.id);
  }

  @Get(':fileId')
  @RequirePermission(WAREHOUSE_PERMISSIONS.CATALOG_MANAGE)
  async read(
    @Param('id') id: string,
    @Param('fileId', ParsePositiveIntPipe) fileId: number,
    @Res({ passthrough: true }) response: Response,
    @Query('size') size?: string,
  ) {
    const file = await this.files.getPreview({
      owner: {
        ...warehouseCatalogPhotoOwner,
        entityId: String(parseWarehouseId(id)),
      },
      fileId,
      size: size === 'medium' ? 'medium' : undefined,
      includeDisplayName: false,
    });
    response.setHeader('Cache-Control', 'private, max-age=300');
    response.vary('Cookie');
    response.vary('Authorization');
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.contentLength,
    });
  }

  @Patch(':fileId/primary')
  @RequirePermission(WAREHOUSE_PERMISSIONS.CATALOG_MANAGE)
  async setPrimary(
    @Param('id') id: string,
    @Param('fileId', ParsePositiveIntPipe) fileId: number,
    @Session() session: UserSession<Auth>,
  ) {
    return this.files.setPrimaryFile({
      owner: await this.owner(id),
      fileId,
      audit: catalogPhotoAudit,
      userId: session.user.id,
    });
  }

  @Delete(':fileId')
  @RequirePermission(WAREHOUSE_PERMISSIONS.CATALOG_MANAGE)
  async remove(
    @Param('id') id: string,
    @Param('fileId', ParsePositiveIntPipe) fileId: number,
    @Session() session: UserSession<Auth>,
  ) {
    return this.files.softDeleteFile({
      owner: await this.owner(id),
      fileId,
      audit: catalogPhotoAudit,
      userId: session.user.id,
    });
  }

  private async owner(id: string) {
    const item = await this.catalog.findOne(id);
    return {
      entityId: item.id,
      ...warehouseCatalogPhotoOwner,
    };
  }
}
