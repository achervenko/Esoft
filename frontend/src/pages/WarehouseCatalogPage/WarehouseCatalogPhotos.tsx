import { useEffect, useRef, useState } from "react";
import { Plus, Star, Trash2 } from "lucide-react";
import {
  warehouseCatalogPhotosApi as api,
  warehouseCatalogError,
  type WarehouseCatalogPhoto,
} from "../../shared/api/warehouse-catalog-api";
import { createRequestKey } from "../../shared/lib/request-key";
import { Notice } from "../../shared/ui/Notice";
import { PhotoGallery } from "../../shared/ui/PhotoGallery";
import { useConfirmation } from "../../shared/ui/useConfirmation";

type PendingPhoto = {
  key: string;
  file: File;
  error?: string;
};

function PendingPhotoPreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return (
    url && (
      <img
        className="warehouse-photo-pending-preview"
        src={url}
        alt={file.name}
      />
    )
  );
}

export function WarehouseCatalogPhotos({
  itemId,
  disabled,
  onSavingChange,
  onPhotosChanged,
}: {
  itemId: string;
  disabled: boolean;
  onSavingChange: (saving: boolean) => void;
  onPhotosChanged: (id: string, primaryPhotoId: number | null) => void;
}) {
  const [photos, setPhotos] = useState<WarehouseCatalogPhoto[]>([]);
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [uploadingKey, setUploadingKey] = useState<string>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const confirm = useConfirmation();

  useEffect(() => {
    const controller = new AbortController();
    void api.list(itemId, controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        setPhotos(next);
        onPhotosChanged(
          itemId,
          next.find((photo) => photo.isPrimary)?.id ?? null,
        );
        setLoadError(undefined);
        setLoading(false);
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(warehouseCatalogError(failure).message);
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [itemId, onPhotosChanged, revision]);

  function reload() {
    setLoading(true);
    setRevision((value) => value + 1);
  }

  async function mutate(operation: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    onSavingChange(true);
    setError(undefined);
    try {
      await operation();
    } catch (failure) {
      setError(warehouseCatalogError(failure).message);
    } finally {
      busy.current = false;
      setSaving(false);
      onSavingChange(false);
      reload();
    }
  }

  function upload(batch: PendingPhoto[]) {
    void mutate(async () => {
      for (const photo of batch) {
        setUploadingKey(photo.key);
        try {
          await api.upload(itemId, photo.file, photo.key);
          setPending((items) => items.filter((item) => item.key !== photo.key));
        } catch (failure) {
          const message = warehouseCatalogError(failure).message;
          setPending((items) =>
            items.map((item) =>
              item.key === photo.key ? { ...item, error: message } : item,
            ),
          );
        }
      }
      setUploadingKey(undefined);
    });
  }

  const locked = disabled || saving || loading;
  const newPhotos = pending.filter((photo) => !photo.error);

  async function removePhoto(photoId: number) {
    if (
      !(await confirm({
        title: "Удалить фотографию?",
        description: "Фотография исчезнет из галереи.",
        confirmLabel: "Удалить",
        variant: "danger",
      }))
    )
      return;
    await mutate(async () => {
      await api.remove(itemId, photoId);
    });
  }

  return (
    <section className="warehouse-catalog-photo">
      <strong>Фото</strong>
      <PhotoGallery
        photos={photos.map((photo) => ({
          id: photo.id,
          name: photo.displayName,
          isPrimary: photo.isPrimary,
          thumbnailUrl: api.url(itemId, photo.id, true),
          imageUrl: api.url(itemId, photo.id),
        }))}
        isLoading={loading}
        error={loadError}
        openLabel="Открыть фото номенклатуры"
        previewLabel="Увеличенное фото номенклатуры"
        showThumbnails
        addPhoto={
          <button
            type="button"
            className="admin-secondary-button"
            aria-label="Добавить фото"
            title="Добавить фото"
            disabled={locked}
            onClick={() => fileInput.current?.click()}
          >
            <Plus size={20} aria-hidden="true" />
          </button>
        }
        actions={(photo) => (
          <div className="warehouse-photo-actions">
            <button
              type="button"
              className="admin-secondary-button"
              aria-label={
                photo.isPrimary ? "Основное фото" : "Сделать основным"
              }
              title={photo.isPrimary ? "Основное фото" : "Сделать основным"}
              aria-disabled={photo.isPrimary || undefined}
              disabled={locked}
              onClick={() =>
                !photo.isPrimary &&
                void mutate(async () => {
                  await api.setPrimary(itemId, photo.id);
                })
              }
            >
              <Star
                size={18}
                fill={photo.isPrimary ? "currentColor" : "none"}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              className="admin-secondary-button"
              aria-label="Удалить фото"
              title="Удалить фото"
              disabled={locked}
              onClick={() => void removePhoto(photo.id)}
            >
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </div>
        )}
      />
      {loadError && (
        <button
          type="button"
          className="admin-secondary-button"
          disabled={locked}
          onClick={reload}
        >
          Обновить фотографии
        </button>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <input
        ref={fileInput}
        aria-label="Файлы фотографий"
        hidden
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        disabled={locked}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          setPending((items) => [
            ...items,
            ...files.map((file) => ({ file, key: createRequestKey() })),
          ]);
        }}
      />
      {pending.length > 0 && (
        <ul className="warehouse-photo-queue">
          {pending.map((photo) => (
            <li key={photo.key}>
              <PendingPhotoPreview file={photo.file} />
              <span>{photo.file.name}</span>
              {uploadingKey === photo.key ? (
                <span role="status">Загрузка…</span>
              ) : (
                photo.error && (
                  <>
                    <Notice tone="error">{photo.error}</Notice>
                    <button
                      type="button"
                      className="admin-secondary-button"
                      disabled={locked}
                      onClick={() => upload([photo])}
                    >
                      Повторить
                    </button>
                  </>
                )
              )}
              <button
                type="button"
                className="admin-secondary-button"
                disabled={locked}
                onClick={() =>
                  setPending((items) =>
                    items.filter((item) => item.key !== photo.key),
                  )
                }
              >
                Убрать из загрузки
              </button>
            </li>
          ))}
        </ul>
      )}
      {newPhotos.length > 0 && (
        <button
          type="button"
          className="admin-primary-button"
          disabled={locked}
          onClick={() => upload(newPhotos)}
        >
          Загрузить фото
        </button>
      )}
    </section>
  );
}
