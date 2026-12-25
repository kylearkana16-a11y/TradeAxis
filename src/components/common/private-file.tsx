"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { DataImage } from "@/components/common/primitives";
import { Spinner, SuccessCheck } from "@/components/ui/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { acceptOf, describeRule, MB, PURPOSE_RULES, type FilePurpose } from "@/lib/attachments";
import type { Completed, CertificateDetails } from "@/server/dal/files";
import { forgetAddress, newClientKey, uploadFile, useFileAddress, type UploadPhase } from "@/state/files";

/** An image held in the page (demo) or a private file (personal), behind a short-lived address. */
export function EvidenceImage({ image, alt, className, onClick }: { image: { data: string; fileId?: string }; alt: string; className?: string; onClick?: () => void }) {
  if (image.fileId) return <PrivateImage fileId={image.fileId} alt={alt} className={className} onClick={onClick} />;
  return <DataImage src={image.data} alt={alt} className={className} onClick={onClick} />;
}

/** A private image. An expired or refused address is asked for once more; after that the failure is shown, never a blank. */
export function PrivateImage({ fileId, alt, className, onClick }: { fileId: string; alt: string; className?: string; onClick?: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const address = useFileAddress(fileId, attempt);
  if (address.status === "loading") return <div className={`${className ?? ""} private-file-state`} role="img" aria-label={`Loading ${alt}`} aria-busy="true" />;
  if (address.status === "unavailable" || attempt > 1) {
    return (
      <div className={`${className ?? ""} private-file-state`} role="img" aria-label={`${alt}: preview unavailable`}>
        <span>Preview unavailable</span>
        <Button size="small" variant="ghost" onClick={() => (forgetAddress(fileId), setAttempt(attempt > 1 ? 0 : attempt + 1))}>
          Retry
        </Button>
      </div>
    );
  }
  return (
    <DataImage
      src={address.url}
      alt={alt}
      className={className}
      onClick={onClick}
      onError={() => {
        forgetAddress(fileId);
        setAttempt(attempt + 1);
      }}
    />
  );
}

interface Item {
  key: string;
  file: File;
  phase: UploadPhase;
  progress: number;
  error: string;
  abort?: AbortController;
}

const PHASE_LABEL: Record<UploadPhase, string> = {
  pending: "Waiting",
  uploading: "Uploading",
  validating: "Checking",
  ready: "Saved",
  failed: "Not saved",
};

interface FileUploaderProps {
  id: string;
  purpose: FilePurpose;
  targetId: string | null;
  label: string;
  /** How many more files the record can hold; absent = one file. */
  room?: number;
  category?: string;
  certificate?: CertificateDetails;
  disabled?: boolean;
  onSaved: (result: Completed) => void;
}

/**
 * Upload control for every private file (P2H): browse or drop, early checks, real progress, cancel, retry. Files go one at a time, so
 * a slow connection is not split and the server's per-record limit is met in order. "Saved" appears only after the server validated the
 * stored file and saved its record.
 */
export function FileUploader({ id, purpose, targetId, label, room, category, certificate, disabled, onSaved }: FileUploaderProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [notice, setNotice] = useState("");
  const [over, setOver] = useState(false);
  const running = useRef(false);
  const queue = useRef<Item[]>([]);
  const rule = PURPOSE_RULES[purpose];
  const multiple = Boolean(rule.perParent) && (room ?? 1) > 1;
  const busy = items.some((i) => ["pending", "uploading", "validating"].includes(i.phase));

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const patch = (key: string, change: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)));

  async function drain() {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const item = queue.current.shift()!;
      const abort = new AbortController();
      patch(item.key, { abort, phase: "pending", error: "" });
      const result = await uploadFile({
        purpose,
        targetId,
        file: item.file,
        clientKey: item.key,
        category,
        certificate,
        signal: abort.signal,
        onPhase: (phase, progress) => patch(item.key, { phase, progress: progress ?? 0 }),
      });
      if (result.ok) {
        patch(item.key, { phase: "ready", progress: 1, abort: undefined });
        onSaved(result.data);
      } else patch(item.key, { phase: "failed", error: result.error, abort: undefined });
    }
    running.current = false;
  }

  function add(files: File[]) {
    if (disabled || !files.length) return;
    const space = room ?? 1;
    const accepted = files.slice(0, Math.max(0, space));
    setNotice(files.length > accepted.length ? (space <= 0 ? "No room left: remove a file first." : `Only ${space} more ${space === 1 ? "file fits" : "files fit"}; the rest were not added.`) : "");
    const fresh = accepted.map((file) => ({ key: newClientKey(), file, phase: "pending" as const, progress: 0, error: "" }));
    setItems((list) => [...list.filter((i) => i.phase !== "ready"), ...fresh]);
    queue.current.push(...fresh);
    void drain();
  }

  function retry(item: Item) {
    // Same key: the server answers with the same reservation, so nothing is stored twice.
    patch(item.key, { phase: "pending", error: "", progress: 0 });
    queue.current.push(item);
    void drain();
  }

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(Array.from(e.dataTransfer.files));
  };

  return (
    <div
      className={`upload-zone${over ? " upload-zone-over" : ""}`}
      onDragOver={(e) => (e.preventDefault(), !disabled && setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <p>{`${describeRule(purpose)} · drag and drop or browse`}</p>
      <Input
        id={id}
        type="file"
        accept={acceptOf(purpose)}
        multiple={multiple}
        disabled={disabled || (room !== undefined && room <= 0)}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          add(files);
        }}
      />
      {items.length > 0 && (
        <ul className="upload-list" aria-label="Uploads">
          {items.map((item) => (
            <li key={item.key} className="upload-item" data-phase={item.phase}>
              <div className="upload-item-head">
                <span className="truncate" title={item.file.name}>
                  {item.file.name}
                </span>
                <span className="muted upload-phase">
                  {item.phase === "ready" ? <SuccessCheck size={16} /> : item.phase !== "failed" && <Spinner />}
                  {`${(item.file.size / MB).toFixed(2)} MB · ${PHASE_LABEL[item.phase]}`}
                </span>
              </div>
              {item.phase === "uploading" && <progress max={1} value={item.progress} aria-label={`Uploading ${item.file.name}`} />}
              {item.error && (
                <span role="alert" className="text-xs text-negative">
                  {item.error}
                </span>
              )}
              <div className="upload-item-actions">
                {item.phase === "uploading" && item.abort && (
                  <Button size="small" variant="ghost" onClick={() => item.abort?.abort()}>
                    Cancel
                  </Button>
                )}
                {item.phase === "failed" && (
                  <>
                    <Button size="small" onClick={() => retry(item)}>
                      Retry
                    </Button>
                    <Button size="small" variant="ghost" onClick={() => setItems((list) => list.filter((i) => i.key !== item.key))}>
                      Dismiss
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {notice && (
        <span role="status" className="text-xs text-muted-foreground">
          {notice}
        </span>
      )}
    </div>
  );
}
