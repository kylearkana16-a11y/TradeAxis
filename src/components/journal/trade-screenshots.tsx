"use client";

import { Input, Label } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useState } from "react";
import { EvidenceImage, FileUploader } from "@/components/common/private-file";
import { Glyph } from "@/components/ui/glyph";
import { Button } from "@/components/ui/button";
import { ImageDialog } from "@/components/ui/dialog";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import type { JournalImage } from "@/lib/domain/types";
import { IMAGE_ACCEPT } from "@/lib/files";
import { IMAGE_CATEGORIES, MAX_IMAGES } from "@/lib/journal";
import { PERSONAL } from "@/lib/mode";
import type { Completed } from "@/server/dal/files";
import { downloadPrivateFile } from "@/state/files";

interface TradeScreenshotsProps {
  tradeId: string;
  images: readonly JournalImage[];
  onAttach: (files: File[], category: string) => Promise<void>;
  onRemove: (image: JournalImage) => void;
  /** Personal mode (P2H): a stored screenshot was saved. */
  onStored?: (result: Completed) => void;
  status: string;
}

const uploadedAt = (time: string) => {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? "" : ` · ${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

export function TradeScreenshots({ tradeId, images, onAttach, onRemove, onStored, status }: TradeScreenshotsProps) {
  const [category, setCategory] = useState<string>(IMAGE_CATEGORIES[0]);
  const [reading, setReading] = useState(false);
  const [viewedId, setViewedId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState("");
  const viewed = images.find((i) => i.id === viewedId);

  async function attach(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    setReading(true);
    await onAttach(files, category);
    setReading(false);
  }

  async function download(image: JournalImage) {
    if (!image.fileId) return;
    const result = await downloadPrivateFile(image.fileId);
    setDownloadError(result.ok ? "" : `Download failed. ${result.error}`);
  }

  const categorySelect = (
    <>
      <Label htmlFor="imageCategory">Screenshot type</Label>
      <NativeSelect id="imageCategory" value={category} onValueChange={setCategory} options={toOptions(IMAGE_CATEGORIES)} />
    </>
  );

  return (
    <Card className="panel info-card">
      <h2>Trade screenshots</h2>
      <p>Upload entry, exit, analysis or annotated chart images to this specific trade.</p>
      {PERSONAL && onStored ? (
        <>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">{categorySelect}</div>
        <FileUploader
          id="tradeScreenshotUpload"
          purpose="journal"
          targetId={tradeId}
          category={category}
          room={MAX_IMAGES - images.length}
          label="Upload trade screenshots"
          onSaved={onStored}
        />
        </>
      ) : (
        <div className="upload-zone">
          <h3>Attach chart images</h3>
          <p>{`PNG, JPG, WEBP or GIF · up to 3 MB each · ${MAX_IMAGES} images per trade`}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">{categorySelect}</div>
          <Input
            type="file"
            aria-label="Upload trade screenshots"
            accept={IMAGE_ACCEPT}
            multiple
            disabled={reading}
            onChange={(e) => attach(e.currentTarget)}
          />
        </div>
      )}
      <div className="attachment-grid">
        {images.map((image) => (
          <div key={image.id} className="attachment-card">
            <EvidenceImage className="attachment-img" image={image} alt={image.name} onClick={() => setViewedId(image.id)} />
            <div className="attachment-caption">
              <div className="min-w-0">
                <strong className="block truncate">{image.name}</strong>
                <small>{`${image.source} · ${image.category}${PERSONAL ? uploadedAt(image.time) : ""}`}</small>
              </div>
              <div className="flex shrink-0">
                {image.fileId && (
                  <Button size="small" variant="ghost" aria-label={`Download ${image.name}`} onClick={() => download(image)}>
                    <Glyph char="↓" />
                  </Button>
                )}
                <Button size="small" variant="ghost" aria-label={`Remove ${image.name}`} onClick={() => onRemove(image)}>
                  <Glyph char="✕" />
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {!images.length && <div className="attachment-empty">No chart evidence attached yet.</div>}
      <div className="status-message" role="status">
        {downloadError || status}
      </div>
      <ImageDialog open={Boolean(viewed)} onClose={() => setViewedId(null)} title={viewed?.name ?? "Trade chart"}>
        {viewed && <EvidenceImage image={viewed} alt={viewed.name} />}
      </ImageDialog>
    </Card>
  );
}
