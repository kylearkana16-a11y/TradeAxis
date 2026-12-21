"use client";

import { Input, Label } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useState } from "react";
import { DataImage } from "@/components/common/primitives";
import { Glyph } from "@/components/ui/glyph";
import { Button } from "@/components/ui/button";
import { ImageDialog } from "@/components/ui/dialog";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import type { JournalImage } from "@/lib/domain/types";
import { IMAGE_ACCEPT } from "@/lib/files";
import { IMAGE_CATEGORIES, MAX_IMAGES } from "@/lib/journal";

interface TradeScreenshotsProps {
  images: readonly JournalImage[];
  onAttach: (files: File[], category: string) => Promise<void>;
  onRemove: (imageId: string) => void;
  status: string;
}

export function TradeScreenshots({ images, onAttach, onRemove, status }: TradeScreenshotsProps) {
  const [category, setCategory] = useState<string>(IMAGE_CATEGORIES[0]);
  const [reading, setReading] = useState(false);
  const [viewedId, setViewedId] = useState<string | null>(null);
  const viewed = images.find((i) => i.id === viewedId);

  async function attach(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    setReading(true);
    await onAttach(files, category);
    setReading(false);
  }

  return (
    <Card className="panel info-card">
      <h2>Trade screenshots</h2>
      <p>Upload entry, exit, analysis or annotated chart images to this specific trade.</p>
      <div className="upload-zone">
        <h3>Attach chart images</h3>
        <p>{`PNG, JPG, WEBP or GIF · up to 3 MB each · ${MAX_IMAGES} images per trade`}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Label htmlFor="imageCategory">Screenshot type</Label>
          <NativeSelect id="imageCategory" value={category} onValueChange={setCategory} options={toOptions(IMAGE_CATEGORIES)} />
        </div>
        <Input
          type="file"
          aria-label="Upload trade screenshots"
          accept={IMAGE_ACCEPT}
          multiple
          disabled={reading}
          onChange={(e) => attach(e.currentTarget)}
        />
      </div>
      <div className="attachment-grid">
        {images.map((image) => (
          <div key={image.id} className="attachment-card">
            <DataImage className="attachment-img" src={image.data} alt={image.name} onClick={() => setViewedId(image.id)} />
            <div className="attachment-caption">
              <div>
                <strong>{image.name}</strong>
                <small>{`${image.source} · ${image.category}`}</small>
              </div>
              <Button size="small" variant="ghost" aria-label={`Remove ${image.name}`} onClick={() => onRemove(image.id)}>
                <Glyph char="✕" />
              </Button>
            </div>
          </div>
        ))}
      </div>
      {!images.length && <div className="attachment-empty">No chart evidence attached yet.</div>}
      <div className="status-message" role="status">
        {status}
      </div>
      <ImageDialog open={Boolean(viewed)} onClose={() => setViewedId(null)} title={viewed?.name ?? "Trade chart"}>
        {viewed && <DataImage src={viewed.data} alt={viewed.name} />}
      </ImageDialog>
    </Card>
  );
}
