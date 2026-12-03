import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import sharp from "sharp";

const require = createRequire(import.meta.url);
export async function verifyCatalogPhotos({ prisma, actor, create }) {
  const dist = "../../../backend/dist/src";
  const { AuditLogService } = require(`${dist}/audit/audit-log.service.js`);
  const { ImageProcessingService } = require(
    `${dist}/image-processing/image-processing.service.js`,
  );
  const { StorageFileService } = require(
    `${dist}/storage/storage-file.service.js`,
  );
  const { StorageFilePolicyService } = require(
    `${dist}/storage/storage-file-policy.service.js`,
  );
  const { storageFilePolicyConfig } = require(
    `${dist}/storage/storage-file-policy.config.js`,
  );
  const { StorageOwnerLockService } = require(
    `${dist}/storage/storage-owner-lock.service.js`,
  );
  const { StorageOwnerService } = require(
    `${dist}/storage/storage-owner.service.js`,
  );
  const { StorageFileUploadService } = require(
    `${dist}/storage/storage-file-upload.service.js`,
  );
  const { StorageFileUploadTransactionService } = require(
    `${dist}/storage/storage-file-upload-transaction.service.js`,
  );
  const { StorageFilePrimaryService } = require(
    `${dist}/storage/storage-file-primary.service.js`,
  );
  const { WarehouseCatalogPhotoService, catalogPhotoAudit } = require(
    `${dist}/warehouse/catalog/catalog-photo.service.js`,
  );
  const { warehouseCatalogPhotoPolicy } = require(
    `${dist}/warehouse/catalog/catalog-photo.policy.js`,
  );

  const item = await create("PHOTO-TEST");
  const owner = {
    module: "warehouse",
    entityType: "warehouse_item_photo",
    entityId: item.id,
  };
  const stored = new Map();
  let failPreview = false;
  const objects = {
    bucket: "test",
    async putObject({ key, body }) {
      if (failPreview && key.endsWith(".preview.webp"))
        throw new Error("offline");
      stored.set(key, body);
      return { key, bucket: this.bucket };
    },
    async getObject(key) {
      assert.ok(stored.has(key));
      return {
        body: Readable.from(stored.get(key)),
        contentType: "image/webp",
      };
    },
    async getObjectOrNull(key) {
      return stored.has(key) ? this.getObject(key) : null;
    },
    async deleteObject(key) {
      stored.delete(key);
    },
  };
  const audit = new AuditLogService(prisma);
  const lock = new StorageOwnerLockService();
  const policy = new StorageFilePolicyService(storageFilePolicyConfig);
  policy.register(warehouseCatalogPhotoPolicy);
  const transaction = new StorageFileUploadTransactionService(
    audit,
    lock,
    policy,
    prisma,
  );
  const upload = new StorageFileUploadService(objects, policy, transaction);
  const primary = new StorageFilePrimaryService(audit, lock, policy, prisma);
  const files = new StorageFileService(
    audit,
    objects,
    lock,
    new StorageOwnerService(prisma),
    primary,
    null,
    prisma,
    upload,
    policy,
  );
  const photos = new WarehouseCatalogPhotoService(
    files,
    new ImageProcessingService(),
    objects,
  );
  const buffer = await sharp({
    create: { width: 400, height: 300, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const input = {
    buffer,
    size: buffer.length,
    originalname: "item.png",
    mimetype: "image/png",
  };
  const legacy = await sharp(buffer).webp().toBuffer();
  stored.set(`warehouse/items/${item.id}/photo.webp`, legacy);
  await Promise.all([
    photos.importLegacy(owner, actor.id),
    photos.importLegacy(owner, actor.id),
  ]);
  const imported = await files.listFiles(owner);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].isPrimary, true);

  const request = randomUUID();
  failPreview = true;
  await assert.rejects(photos.upload(owner, input, request, actor.id), {
    status: 503,
  });
  assert.equal((await files.listFiles(owner)).length, 1);
  failPreview = false;
  const [first, replay, second] = await Promise.all([
    photos.upload(owner, input, request, actor.id),
    photos.upload(owner, input, request, actor.id),
    photos.upload(
      owner,
      { ...input, originalname: "second.png" },
      randomUUID(),
      actor.id,
    ),
  ]);
  assert.equal(first.id, replay.id);
  assert.equal((await files.listFiles(owner)).length, 3);

  await files.getPreview({ owner, fileId: first.id, size: "medium" });
  await assert.rejects(
    files.getPreview({ owner: { ...owner, entityId: "0" }, fileId: first.id }),
    { status: 404 },
  );
  const action = { owner, audit: catalogPhotoAudit, userId: actor.id };
  await files.setPrimaryFile({ ...action, fileId: second.id });
  assert.deepEqual(
    (await files.listFiles(owner))
      .filter((file) => file.isPrimary)
      .map((file) => file.id),
    [second.id],
  );
  await files.softDeleteFile({ ...action, fileId: second.id });
  assert.deepEqual(
    (await files.listFiles(owner))
      .filter((file) => file.isPrimary)
      .map((file) => file.id),
    [imported[0].id],
  );
}
