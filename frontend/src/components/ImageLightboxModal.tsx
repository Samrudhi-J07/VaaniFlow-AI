import { useEffect } from "react";
import { ChevronLeft, ChevronRight, Image as ImageIcon, X } from "lucide-react";
import { vfHoverClass } from "../utils/interactiveHover";

export interface LightboxImageItem {
  id: string;
  src: string;
  filename: string;
  sizeBytes?: number;
  mimeType?: string;
}

interface ImageLightboxModalProps {
  images: LightboxImageItem[];
  activeIndex: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ImageLightboxModal({
  images,
  activeIndex,
  onChangeIndex,
  onClose,
}: ImageLightboxModalProps) {
  const isOpen = images.length > 0 && activeIndex >= 0 && activeIndex < images.length;
  const current = isOpen ? images[activeIndex] : null;

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft" && images.length > 1) {
        e.preventDefault();
        onChangeIndex((activeIndex - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight" && images.length > 1) {
        e.preventDefault();
        onChangeIndex((activeIndex + 1) % images.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, images.length, isOpen, onChangeIndex, onClose]);

  if (!isOpen || !current) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Image preview: ${current.filename}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4 sm:p-6 backdrop-blur-md vf-animate-reveal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="vf-side-panel relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl p-3 sm:p-4"
      >
        {/* Modal Header */}
        <div className="mb-3 flex items-center justify-between gap-3 border-b border-white/[0.08] pb-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/16 ring-1 ring-emerald-300/35">
              <ImageIcon className="h-3.5 w-3.5 text-emerald-300" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs sm:text-sm font-medium text-[#F4F7F5]">
                {current.filename}
              </p>
              <p className="text-[11px] text-slate-400">
                {[current.mimeType?.replace("image/", "").toUpperCase(), formatBytes(current.sizeBytes)]
                  .filter(Boolean)
                  .join(" · ")}
                {images.length > 1 ? ` · ${activeIndex + 1} of ${images.length}` : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close image preview"
            className={`${vfHoverClass("icon")} flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-slate-200 ring-1 ring-white/[0.12] hover:text-white cursor-pointer`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Enlarged Image Stage */}
        <div className="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden rounded-2xl bg-black/45 ring-1 ring-white/[0.08] p-2">
          <img
            src={current.src}
            alt={current.filename}
            className="max-h-[70vh] max-w-full rounded-xl object-contain shadow-[0_18px_48px_rgba(0,0,0,0.65)]"
          />

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  onChangeIndex((activeIndex - 1 + images.length) % images.length)
                }
                aria-label="Previous image"
                className={`${vfHoverClass("icon")} absolute left-3 flex h-9 w-9 items-center justify-center rounded-full bg-[#091512]/85 text-slate-100 ring-1 ring-emerald-300/30 backdrop-blur-md cursor-pointer`}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onChangeIndex((activeIndex + 1) % images.length)}
                aria-label="Next image"
                className={`${vfHoverClass("icon")} absolute right-3 flex h-9 w-9 items-center justify-center rounded-full bg-[#091512]/85 text-slate-100 ring-1 ring-emerald-300/30 backdrop-blur-md cursor-pointer`}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
