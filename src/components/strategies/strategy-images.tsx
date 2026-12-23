"use client";

import { useState } from "react";
import { EvidenceImage, FileUploader } from "@/components/common/private-file";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/ui/glyph";
import { Label } from "@/components/ui/input";
import { PURPOSE_RULES } from "@/lib/attachments";
import { removeFileAction } from "@/server/actions/files";
import { downloadPrivateFile } from "@/state/files";
import { callServer } from "@/state/saved-records";
import { dropStrategyImage, putStrategyImage, useWorkspace } from "@/state/workspace-store";

/**
 * Personal mode (P2H): reference images of a saved strategy, stored privately. Adding or removing one is saved at once and never changes
 * the strategy's rules, plans, archive state or which trades carry it.
 */
export function StrategyImages({ strategyId }: { strategyId: string }) {
  const { strategies } = useWorkspace();
  const strategy = strategies.find((s) => s.id === strategyId);
  const [status, setStatus] = useState("");
  if (!strategy) return null;
  const images = strategy.images.filter((i) => i.fileId);
  const limit = PURPOSE_RULES.strategy.perParent!;

  async function remove(fileId: string, name: string) {
    if (!window.confirm(`Remove ${name}? The stored image is deleted. The strategy and its trades do not change.`)) return;
    setStatus("Removing…");
    const result = await callServer(() => removeFileAction(fileId));
    if (!result.ok) return setStatus(`Not removed. ${result.error}`);
    dropStrategyImage(strategyId, fileId);
    setStatus(result.data.objectRemoved ? "Image removed." : "Image removed. Deleting the stored file is queued and will be retried.");
  }

  async function download(fileId: string) {
    const result = await downloadPrivateFile(fileId);
    if (!result.ok) setStatus(`Download failed. ${result.error}`);
  }

  return (
    <div className="profile-field full" role="group" aria-labelledby="stratImagesLabel">
      <Label id="stratImagesLabel">Reference chart images</Label>
      {strategy.archivedAt ? (
        <span className="help">Archived: the images are kept with the strategy. Restore it to add more.</span>
      ) : (
        <FileUploader
          id="stratReferenceUpload"
          purpose="strategy"
          targetId={strategyId}
          room={limit - images.length}
          label="Add reference images"
          onSaved={(result) => {
            if (result.purpose !== "strategy") return;
            putStrategyImage(result.strategyId, { name: result.image.name, data: "", fileId: result.image.id, mime: result.image.mime, size: result.image.size });
            setStatus(`Saved: ${result.image.name}.`);
          }}
        />
      )}
      {images.length > 0 && (
        <div className="attachment-grid">
          {images.map((image) => (
            <div key={image.fileId} className="attachment-card">
              <EvidenceImage className="attachment-img strat-saved-image" image={image} alt={image.name} />
              <div className="attachment-caption">
                <div className="min-w-0">
                  <strong className="block truncate">{image.name}</strong>
                </div>
                <div className="flex shrink-0">
                  <Button size="small" variant="ghost" aria-label={`Download ${image.name}`} onClick={() => download(image.fileId!)}>
                    <Glyph char="↓" />
                  </Button>
                  <Button size="small" variant="ghost" aria-label={`Remove ${image.name}`} onClick={() => remove(image.fileId!, image.name)}>
                    <Glyph char="✕" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <span className="help" role="status">
        {status}
      </span>
    </div>
  );
}
