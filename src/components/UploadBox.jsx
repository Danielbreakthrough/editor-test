"use client";

import { useRef, useState } from "react";
import { FileText, ImageIcon, UploadCloud, X, Film } from "lucide-react";

function prettySize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function iconFor(file) {
  if (file.type.startsWith("image/")) return ImageIcon;
  if (file.type.startsWith("video/")) return Film;
  return FileText;
}

export default function UploadBox({
  files = [],
  onFilesSelected,
  multiple = false,
  accept = undefined,
  hint = undefined,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  function handleFiles(fileList) {
    const selected = Array.from(fileList);
    onFilesSelected(multiple ? [...files, ...selected] : selected.slice(0, 1));
  }

  function removeAt(index) {
    onFilesSelected(files.filter((_, i) => i !== index));
  }

  return (
    <div className="w-full">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
        }}
        className={`group relative flex cursor-pointer flex-col items-center justify-center gap-4 rounded-3xl border-2 border-dashed bg-card px-6 py-14 text-center transition-all duration-200 ${
          dragging
            ? "border-primary bg-primary-soft/60 scale-[1.01]"
            : "border-border hover:border-primary/60 hover:bg-primary-soft/25"
        }`}
      >
        <span
          className={`flex size-16 items-center justify-center rounded-2xl bg-primary-soft text-primary transition-transform duration-200 ${
            dragging ? "-translate-y-1" : "group-hover:-translate-y-1"
          }`}
        >
          <UploadCloud className="size-8" strokeWidth={1.6} />
        </span>

        <div className="space-y-1">
          <p className="font-display text-lg font-semibold text-foreground">
            Drop your file{multiple ? "s" : ""} here
          </p>
          <p className="text-sm text-muted-foreground">
            or{" "}
            <span className="font-semibold text-primary underline underline-offset-4">
              browse from your device
            </span>
          </p>
        </div>

        <p className="text-xs text-muted-foreground">
          {hint || (accept ? `Accepted: ${accept}` : "PDF, Word, Excel, PowerPoint, images and more")}
        </p>

        <input
          ref={inputRef}
          type="file"
          multiple={multiple}
          accept={accept}
          hidden
          onChange={(e) => {
            if (e.target.files?.length) handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {files.length > 0 && (
        <ul className="mt-4 space-y-2">
          {files.map((file, index) => {
            const Icon = iconFor(file);
            return (
              <li
                key={`${file.name}-${index}`}
                className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-soft"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                  <Icon className="size-5" strokeWidth={1.7} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-foreground">
                    {file.name}
                  </span>
                  <span className="block text-xs text-muted-foreground">{prettySize(file.size)}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${file.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    removeAt(index);
                  }}
                  className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                >
                  <X className="size-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
