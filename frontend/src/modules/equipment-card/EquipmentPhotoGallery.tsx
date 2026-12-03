import type { EquipmentFile } from "../../shared/api/equipment-files/equipment-files.types";
import { getFilePreviewUrl } from "../../shared/api/files-api";
import { PhotoGallery } from "../../shared/ui/PhotoGallery";
import { getDisplayName } from "../equipment-documents/equipment-document-utils";

export function EquipmentPhotoGallery({
  error,
  isLoading,
  photos,
  visibleId,
}: {
  error?: string | null;
  isLoading?: boolean;
  photos: EquipmentFile[];
  visibleId: number;
}) {
  return (
    <PhotoGallery
      error={error}
      isLoading={isLoading}
      photos={photos.map((photo) => ({
        id: photo.id,
        isPrimary: photo.isPrimary,
        name: getDisplayName(photo),
        thumbnailUrl: getFilePreviewUrl(
          { fileId: photo.id, visibleId },
          { size: "medium", version: photo.createdAt },
        ),
        imageUrl: getFilePreviewUrl(
          { fileId: photo.id, visibleId },
          { version: photo.createdAt },
        ),
      }))}
      openLabel="Открыть фото оборудования"
      previewLabel="Увеличенное фото оборудования"
    />
  );
}
