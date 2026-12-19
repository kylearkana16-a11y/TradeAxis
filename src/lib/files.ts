export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const IMAGE_ACCEPT = IMAGE_TYPES.join(",");
export const MEGABYTE = 1024 * 1024;

/** Reads a file as a data URL and rejects content whose type differs from the declared one. */
export function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const data = String(reader.result);
      if (data.startsWith(`data:${file.type};base64,`)) resolve(data);
      else reject(new Error("Invalid file content"));
    };
    reader.readAsDataURL(file);
  });
}

export const isImageData = (data: string) => /^data:image\/(png|jpeg|webp|gif);base64,/.test(data);
export const isEvidenceData = (data: string) => isImageData(data) || data.startsWith("data:application/pdf;base64,");

export function downloadUrl(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}

export function downloadText(content: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  downloadUrl(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Cell = string | number | null;

/** Quotes a CSV cell and neutralizes spreadsheet formulas. */
export function csvCell(value: Cell): string {
  let text = String(value ?? "");
  if (/^[=+@-]/.test(text) && Number.isNaN(Number(text))) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export const toCsv = (rows: Cell[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n");
