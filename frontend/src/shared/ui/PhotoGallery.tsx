import { ChevronLeft, ChevronRight, ImageIcon, Star } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AsyncImage } from "./AsyncImage";
import { ImagePreviewModal } from "./ImagePreviewModal";
import "./PhotoGallery.css";

type GalleryPhoto = {
  id: number;
  isPrimary: boolean;
  name: string;
  thumbnailUrl: string;
  imageUrl: string;
};

export function PhotoGallery({
  error = null,
  isLoading = false,
  photos,
  openLabel,
  previewLabel,
  showThumbnails = false,
  actions,
  addPhoto,
}: {
  error?: string | null;
  isLoading?: boolean;
  photos: GalleryPhoto[];
  openLabel: string;
  previewLabel: string;
  showThumbnails?: boolean;
  actions?: (photo: GalleryPhoto) => ReactNode;
  addPhoto?: ReactNode;
}) {
  const sortedPhotos = useMemo(
    () =>
      [...photos].sort((left, right) => {
        if (left.isPrimary !== right.isPrimary) {
          return left.isPrimary ? -1 : 1;
        }

        return right.id - left.id;
      }),
    [photos],
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const activePhoto = sortedPhotos[activeIndex] ?? null;
  const photoSetKey = useMemo(
    () =>
      sortedPhotos
        .map(
          (photo) => `${photo.id}:${photo.isPrimary ? "primary" : "regular"}`,
        )
        .join("|"),
    [sortedPhotos],
  );

  useEffect(() => {
    setActiveIndex(0);
    setIsPreviewOpen(false);
  }, [photoSetKey]);

  const canNavigate = sortedPhotos.length > 1;

  const showPrevious = () => {
    setActiveIndex((currentIndex) =>
      currentIndex === 0 ? sortedPhotos.length - 1 : currentIndex - 1,
    );
  };

  const showNext = () => {
    setActiveIndex((currentIndex) =>
      currentIndex === sortedPhotos.length - 1 ? 0 : currentIndex + 1,
    );
  };

  return (
    <div className="equipment-photo-gallery">
      <div
        className={`equipment-photo-frame${activePhoto ? "" : " equipment-photo-frame--empty"}`}
      >
        {activePhoto ? (
          <button
            aria-label={openLabel}
            className="equipment-photo-preview-button"
            onClick={() => setIsPreviewOpen(true)}
            type="button"
          >
            <AsyncImage alt={activePhoto.name} src={activePhoto.thumbnailUrl} />
          </button>
        ) : (
          <div className="equipment-photo-placeholder">
            <ImageIcon aria-hidden="true" size={34} />
            <span>
              {error ?? (isLoading ? "Загрузка фото..." : "Фото не загружено")}
            </span>
          </div>
        )}
        {activePhoto && actions?.(activePhoto)}
      </div>

      {canNavigate && !showThumbnails ? (
        <div className="equipment-photo-controls">
          <button
            aria-label="Предыдущее фото"
            onClick={showPrevious}
            type="button"
          >
            <ChevronLeft aria-hidden="true" size={18} />
          </button>
          <span>
            {activeIndex + 1} / {sortedPhotos.length}
          </span>
          <button aria-label="Следующее фото" onClick={showNext} type="button">
            <ChevronRight aria-hidden="true" size={18} />
          </button>
        </div>
      ) : null}

      {showThumbnails && (sortedPhotos.length > 0 || addPhoto) && (
        <div className="photo-gallery-thumbnails">
          {sortedPhotos.map((photo, index) => (
            <button
              type="button"
              key={photo.id}
              aria-pressed={index === activeIndex}
              aria-label={
                photo.isPrimary ? `${photo.name}, основное фото` : photo.name
              }
              onClick={() => setActiveIndex(index)}
            >
              <AsyncImage src={photo.thumbnailUrl} alt={photo.name} />
              {photo.isPrimary && (
                <Star
                  className="photo-gallery-primary-badge"
                  size={12}
                  fill="currentColor"
                  aria-hidden="true"
                />
              )}
            </button>
          ))}
          {addPhoto}
        </div>
      )}

      {isPreviewOpen && activePhoto ? (
        <ImagePreviewModal
          ariaLabel={previewLabel}
          counterLabel={
            canNavigate
              ? `${activeIndex + 1} / ${sortedPhotos.length}`
              : undefined
          }
          imageAlt={activePhoto.name}
          imageUrl={activePhoto.imageUrl}
          onClose={() => setIsPreviewOpen(false)}
          onNext={canNavigate ? showNext : undefined}
          onPrevious={canNavigate ? showPrevious : undefined}
        />
      ) : null}
    </div>
  );
}
