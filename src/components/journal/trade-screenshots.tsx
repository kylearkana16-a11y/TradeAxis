"use client";

import { Input, Label } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useState } from "react";
import { EvidenceImage, FileUploader } from "@/components/common/private-file";
import { Glyph } from "@/components/ui/glyph";
import { Button } from "@/components/ui/button";
import { ImageDialog } from "@/components/ui/dialog";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { UNAVAILABLE_LABEL } from "@/lib/connector/capture";
import type { CaptureNote, JournalImage } from "@/lib/domain/types";
import { IMAGE_ACCEPT } from "@/lib/files";
import { IMAGE_CATEGORIES, MAX_IMAGES } from "@/lib/journal";
import { PERSONAL } from "@/lib/mode";
import type { Completed } from "@/server/dal/files";
import { downloadPrivateFile } from "@/state/files";

interface TradeScreenshotsProps {
  tradeId: string;
  images: readonly JournalImage[];
  /** P2J-R1: automatic screenshots that could not be captured or saved. */
  captureNotes?: readonly CaptureNote[];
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

/** P2J-R1: the capture's own time to the second (not the execution time, which the trade shows), its deal and chart timeframe. */
function captionOf(image: JournalImage): string {
  if (!image.capture) return `${image.source} · ${image.category}${PERSONAL ? uploadedAt(image.time) : ""}`;
  const at = new Date(image.capture.capturedAt);
  const when = Number.isNaN(at.getTime()) ? "" : ` · captured ${at.toISOString().slice(0, 19).replace("T", " ")} UTC`;
  return `${image.source} · ${image.category}${when}${image.capture.deal ? ` · deal ${image.capture.deal}` : ""}${image.capture.timeframe ? ` · ${image.capture.timeframe}` : ""}`;
}

function noteText(n: CaptureNote) {
  const side = n.side === "entry" ? "Entry" : "Exit";
  const why = UNAVAILABLE_LABEL[n.reason as keyof typeof UNAVAILABLE_LABEL] ?? "it could not be captured";
  // P2J-R1 stages: a capture on its way is said to be on its way; one that was not made says why. Nothing is shown as an image until published.
  if (n.stage === "pending_upload") return `${side} screenshot: Pending upload from TradeAxis Connector.`;
  if (n.stage === "pending_publication") return `${side} screenshot: Pending publication. It is saved to this journal the next time TradeAxis is open.`;
  if (n.stage === "failed") return `${side} screenshot failed: ${why}.`;
  return `${side} screenshot unavailable: ${why}.`;
}

export function TradeScreenshots({ tradeId, images, captureNotes = [], onAttach, onRemove, onStored, status }: TradeScreenshotsProps) {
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
                <small>{captionOf(image)}</small>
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
      {captureNotes.map((n) => (
        <p key={`${n.side}-${n.capturedAt}`} className="muted" data-testid="capture-note">
          {noteText(n)}
        </p>
      ))}
      <div className="status-message" role="status">
        {downloadError || status}
      </div>
      <ImageDialog open={Boolean(viewed)} onClose={() => setViewedId(null)} title={viewed?.name ?? "Trade chart"}>
        {viewed && <EvidenceImage image={viewed} alt={viewed.name} />}
      </ImageDialog>
    </Card>
  );
}
