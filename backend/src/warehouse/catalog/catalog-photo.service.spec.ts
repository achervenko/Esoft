import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import { ImageProcessingService } from '../../image-processing/image-processing.service';
import { StorageFileService } from '../../storage/storage-file.service';
import { StorageObjectService } from '../../storage/storage-object.service';
import { WarehouseCatalogPhotoService } from './catalog-photo.service';

it.each([
  [300, 180],
  [180, 300],
])(
  'uploads the same central square from a %i×%i source at both resolutions',
  async (width, height) => {
    const uploadFile = jest.fn().mockResolvedValue({ id: 1 });
    const module = await Test.createTestingModule({
      providers: [
        WarehouseCatalogPhotoService,
        ImageProcessingService,
        { provide: StorageFileService, useValue: { uploadFile } },
        { provide: StorageObjectService, useValue: {} },
      ],
    }).compile();
    try {
      const centre = await sharp({
        create: { width: 180, height: 180, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      const image = await sharp({
        create: { width, height, channels: 3, background: '#0000ff' },
      })
        .composite([{ input: centre, gravity: 'centre' }])
        .png()
        .toBuffer();
      const owner = {
        module: 'warehouse',
        entityType: 'warehouse_item_photo',
        entityId: '9',
      };
      const requestKey = 'bd6a262c-be3b-4be2-9dd4-4691f5059d85';
      await module.get(WarehouseCatalogPhotoService).upload(
        owner,
        {
          buffer: image,
          size: image.length,
          originalname: 'item.png',
          mimetype: 'image/png',
        },
        requestKey,
        'operator',
      );
      const [input] = uploadFile.mock.calls[0] as [
        Parameters<StorageFileService['uploadFile']>[0],
      ];
      expect(input.owner).toEqual(owner);
      expect(input.requestKey).toBe(requestKey);
      expect(input.documentType).toBe('warehouse_item_photo');
      for (const [imageBuffer, size] of [
        [input.file?.buffer, 180],
        [input.preview, 256],
      ] as const) {
        expect(imageBuffer).toBeDefined();
        const result = await sharp(imageBuffer)
          .raw()
          .toBuffer({ resolveWithObject: true });
        expect(result.info).toMatchObject({ width: size, height: size });
        expect(result.data[0]).toBeGreaterThan(240);
        expect(result.data[2]).toBeLessThan(15);
      }
    } finally {
      await module.close();
    }
  },
);
