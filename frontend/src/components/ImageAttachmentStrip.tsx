import { useRef } from "react";
import {
  AlertCircle,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import type { PendingImageItem } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface ImageAttachmentStripProps {
  items: PendingImageItem[];
  maxImages: number;
  disabled?: boolean;
  onRemove: (localId: string) => void;
  onReplaceFile: (localId: string, file: File) => void;
  onAddMoreFiles: (files: FileList | File[]) => void;
  onPreview: (index: number) => void;
}

export function ImageAttachmentStrip({
  items,
  maxImages,
  disabled = false,
  onRemove,
  onReplaceFile,
  onAddMoreFiles,
  onPreview,
}: ImageAttachmentStripProps) {
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);

  if (items.length === 0) return null;

  const uploadingCount = items.filter((item) => item.status === "uploading").length;
  const readyCount = items.filter((item) => item.status === "uploaded").length;

  return (
    <div
      aria-label="Attached image previews"
      className="border-b border-white/[0.07] px-3.5 pt-2.5 pb-2"
    >
      <input
        ref={replaceInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const targetId = replaceTargetIdRef.current;
          const file = e.target.files?.[0];
          if (targetId && file) {
            onReplaceFile(targetId, file);
          }
          replaceTargetIdRef.current = null;
          e.target.value = "";
        }}
      />

      <input
        ref={addMoreInputRef}
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAddMoreFiles(e.target.files);
          }
          e.target.value = "";
        }}
      />

      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="font-medium text-emerald-200/95">
          {uploadingCount > 0
            ? `Uploading ${uploadingCount} image${uploadingCount > 1 ? "s" : ""}...`
            : `${readyCount} image${readyCount !== 1 ? "s" : ""} ready (${items.length}/${maxImages})`}
        </span>
        <span className="hidden sm:inline text-slate-400">
          Click preview to enlarge · Ask a question by voice or text
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {items.map((item, idx) => {
          const isUploading = item.status === "uploading";
          const isError = item.status === "error";

          return (
            <div
              key={item.localId}
              style={{ animationDelay: `${Math.min(idx * 45, 180)}ms` }}
              className={`vf-stagger-item group relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-[#071511] transition-all duration-200 ${
                isError
                  ? "ring-1 ring-amber-400/60 shadow-[0_6px_16px_rgba(245,158,11,0.18)]"
                  : isUploading
                    ? "ring-1 ring-emerald-300/45 shadow-[0_6px_18px_rgba(16,185,129,0.2)]"
                    : "ring-1 ring-emerald-400/45 shadow-[0_6px_20px_rgba(16,185,129,0.24)] hover:ring-emerald-300/75"
              }`}
              title={
                isError
                  ? item.errorMessage || "Upload failed"
                  : `${item.filename} (${Math.round(item.sizeBytes / 1024)} KB)`
              }
            >
              <button
                type="button"
                onClick={() => onPreview(idx)}
                aria-label={`Enlarge ${item.filename}`}
                className={`${vfHoverClass("card")} vf-tilt-card block h-full w-full rounded-2xl cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-300`}
              >
                <img
                  src={item.previewUrl}
                  alt={item.filename}
                  className={`h-full w-full object-cover transition duration-200 ${
                    isUploading
                      ? "scale-105 opacity-55 blur-[1px]"
                      : "group-hover:scale-105"
                  }`}
                />
              </button>

              {/* Upload Progress Overlay */}
              {isUploading && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/45 px-1.5">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-300" />
                  <span className="mt-0.5 text-[10px] font-semibold text-emerald-100 tabular-nums">
                    {item.progress}%
                  </span>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-cyan-300 transition-[width] duration-150"
                      style={{ width: `${Math.max(8, item.progress)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Error Indicator Overlay */}
              {isError && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-amber-950/75 px-1 text-center">
                  <AlertCircle className="h-4 w-4 text-amber-300" />
                  <span className="mt-0.5 text-[9px] font-medium text-amber-100 leading-tight">
                    Error
                  </span>
                </div>
              )}

              {/* Enlarge badge bottom-left on hover when ready */}
              {!isUploading && !isError && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-1 left-1 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-black/65 text-slate-200 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                >
                  <Maximize2 className="h-2.5 w-2.5" />
                </span>
              )}

              {/* Replace & Remove controls */}
              <div className="absolute top-1 right-1 flex items-center gap-1">
                {!disabled && !isUploading && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      replaceTargetIdRef.current = item.localId;
                      replaceInputRef.current?.click();
                    }}
                    title="Replace image"
                    aria-label={`Replace ${item.filename}`}
                    className={`${vfHoverClass("icon")} flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-slate-200 ring-1 ring-white/20 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-emerald-300 cursor-pointer`}
                  >
                    <RefreshCw className="h-2.5 w-2.5" />
                  </button>
                )}
                {!disabled && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(item.localId);
                    }}
                    title="Remove image"
                    aria-label={`Remove ${item.filename}`}
                    className={`${vfHoverClass("icon")} flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-slate-200 ring-1 ring-white/20 hover:bg-rose-500/80 hover:text-white cursor-pointer`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {items.length < maxImages && !disabled && (
          <button
            type="button"
            onClick={() => addMoreInputRef.current?.click()}
            title="Add another image (JPG, JPEG, PNG, WEBP)"
            aria-label="Add another image"
            className={`${vfHoverClass("icon")} flex h-16 w-12 shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-emerald-300/35 bg-white/[0.04] text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/12 cursor-pointer`}
          >
            <Plus className="h-4 w-4" />
            <span>Add</span>
          </button>
        )}
      </div>
    </div>
  );
}
