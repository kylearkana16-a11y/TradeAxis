import type { StoredImage } from "@/lib/domain/types";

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

interface ReadImagesOptions {
  /** How many more images fit. */
  room: number;
  limitMessage: string;
  maxMegabytes: number;
  read?: (file: File) => Promise<string>;
}

/** Reads the acceptable images and explains each rejection. */
export async function readImages(files: readonly File[], { room, limitMessage, maxMegabytes, read = readAsDataUrl }: ReadImagesOptions) {
  const images: StoredImage[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (images.length >= room) {
      errors.push(limitMessage);
      break;
    }
    if (!IMAGE_TYPES.includes(file.type)) errors.push(`${file.name}: unsupported image type.`);
    else if (file.size > maxMegabytes * MEGABYTE) errors.push(`${file.name}: exceeds ${maxMegabytes} MB.`);
    else {
      try {
        images.push({ name: file.name, data: await read(file) });
      } catch {
        errors.push(`${file.name}: could not read image.`);
      }
    }
  }
  return { images, errors };
}

/** Leading bytes of each accepted format, base64-encoded. The declared type alone only reflects the file name. */
const SIGNATURES: Record<string, string> = {
  "image/png": "iVBORw0KGgo",
  "image/jpeg": "/9j/",
  "image/webp": "UklGR",
  "image/gif": "R0lGOD",
  "application/pdf": "JVBERi0",
};

export const matchesType = (data: string, type: string) =>
  Object.hasOwn(SIGNATURES, type) && data.startsWith(`data:${type};base64,${SIGNATURES[type]}`);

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
  // A spreadsheet also reads a formula after leading spaces, and treats a leading tab or line break as the start of one.
  if (/^(?:\s*[=+@-]|[\t\r\n])/.test(text) && Number.isNaN(Number(text))) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export const toCsv = (rows: Cell[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n");

/** Opens a stored PDF in the browser's own viewer. Browsers block data URLs there, so it becomes a blob. */
export function openPdf(dataUrl: string) {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
