/**
 * P2H attachment rules, shared by the browser (early feedback) and the server (the decision). The server applies `inspectFile` to the
 * bytes it received, writes exactly those bytes and reads them back (P2H-R); the file name and the browser's declared type only have to
 * agree with what the bytes are. Limits are the approved ones of the app. 1 MB = 1,048,576 bytes.
 */

export const MB = 1024 * 1024;

export type FilePurpose = "journal" | "strategy" | "certificate" | "receipt" | "profile";
export type AttachmentMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "application/pdf";

const IMAGES: AttachmentMime[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export interface PurposeRule {
  label: string;
  maxBytes: number;
  types: readonly AttachmentMime[];
  /** Files one parent may hold; absent = one file that a new upload replaces. */
  perParent?: number;
}

export const PURPOSE_RULES: Record<FilePurpose, PurposeRule> = {
  journal: { label: "Trade screenshot", maxBytes: 3 * MB, types: IMAGES, perParent: 8 },
  strategy: { label: "Strategy image", maxBytes: 2 * MB, types: IMAGES, perParent: 4 },
  certificate: { label: "Certificate", maxBytes: 3 * MB, types: [...IMAGES, "application/pdf"] },
  receipt: { label: "Receipt", maxBytes: 3 * MB, types: [...IMAGES, "application/pdf"] },
  profile: { label: "Profile photo", maxBytes: 2 * MB, types: IMAGES },
};

/** Images larger than this in either direction, or with more pixels in total, are refused before anything decodes them. */
export const MAX_SIDE = 16384;
export const MAX_PIXELS = 40_000_000;

/** Header the browser's upload request carries (P2H-R); a plain cross-site form cannot send it. */
export const UPLOAD_HEADER = "x-tradeaxis-upload";
/** The address the browser sends one reserved file's bytes to. */
export const uploadPath = (fileId: string) => `/api/files/${encodeURIComponent(fileId)}`;

/** Lifetime of a signed read address. It works as a bearer link until then. */
export const READ_SECONDS = 300;

const EXTENSIONS: Record<AttachmentMime, readonly string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "application/pdf": ["pdf"],
};

const TYPE_NAMES: Record<AttachmentMime, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPG",
  "image/webp": "WEBP",
  "image/gif": "GIF",
  "application/pdf": "PDF",
};

export const acceptOf = (purpose: FilePurpose) => PURPOSE_RULES[purpose].types.join(",");
export const describeRule = (purpose: FilePurpose) => {
  const rule = PURPOSE_RULES[purpose];
  return `${rule.types.map((t) => TYPE_NAMES[t]).join(", ")} · up to ${rule.maxBytes / MB} MB${rule.perParent ? ` each · ${rule.perParent} per record` : ""}`;
};

export const isAttachmentMime = (value: unknown): value is AttachmentMime => typeof value === "string" && Object.hasOwn(EXTENSIONS, value);

/** The last path part, without control characters, trimmed and at most 255 characters with the extension kept. Metadata only. */
export function cleanFileName(raw: string): string {
  const last = String(raw).split(/[\\/]/).pop() ?? "";
  const name = last.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!name || name === "." || name === "..") return "file";
  if (name.length <= 255) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
  return name.slice(0, 255 - ext.length) + ext;
}

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The type the leading bytes prove, or null. SVG, HTML, scripts and executables match nothing and are therefore refused. */
export function sniffType(bytes: Uint8Array): AttachmentMime | null {
  const at = (offset: number, ...values: number[]) => values.every((v, i) => bytes[offset + i] === v);
  const ascii = (offset: number, text: string) => at(offset, ...Array.from(text, (c) => c.charCodeAt(0)));
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(0, "%PDF-")) return "application/pdf";
  return null;
}

const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u24le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);

/** Width and height from the image header, without decoding it. Null when the header is missing or damaged. */
export function imageSize(bytes: Uint8Array, mime: AttachmentMime): { width: number; height: number } | null {
  const ok = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  switch (mime) {
    case "image/png":
      // The first chunk must be IHDR.
      if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
      return ok(u32be(bytes, 16), u32be(bytes, 20));
    case "image/gif":
      return bytes.length < 10 ? null : ok(u16le(bytes, 6), u16le(bytes, 8));
    case "image/webp": {
      if (bytes.length < 30) return null;
      const chunk = String.fromCharCode(...bytes.subarray(12, 16));
      if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) return ok(u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff);
      if (chunk === "VP8L" && bytes[20] === 0x2f) {
        const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
        return ok((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
      }
      if (chunk === "VP8X") return ok(u24le(bytes, 24) + 1, u24le(bytes, 27) + 1);
      return null;
    }
    case "image/jpeg": {
      // Walks the markers to the first start-of-frame.
      let o = 2;
      while (o + 9 < bytes.length) {
        if (bytes[o] !== 0xff) return null;
        const marker = bytes[o + 1];
        if (marker === 0xff) {
          o += 1;
          continue;
        }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          o += 2;
          continue;
        }
        const length = u16be(bytes, o + 2);
        if (length < 2) return null;
        const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
        if (frame) return ok(u16be(bytes, o + 7), u16be(bytes, o + 5));
        if (marker === 0xd9 || marker === 0xda) return null;
        o += 2 + length;
      }
      return null;
    }
    default:
      return null;
  }
}

export type Inspection = { ok: true; mime: AttachmentMime; width: number | null; height: number | null } | { ok: false; error: string };

/**
 * Decides whether these bytes may be stored as a file of `purpose`. The declared type and the file name's extension must both match the
 * type the bytes prove; images need a sound header within the size limits; a PDF needs its header and end marker.
 * No malware scanning is done here or anywhere else in TradeAxis.
 */
export function inspectFile(bytes: Uint8Array, declared: { name: string; mime: string }, purpose: FilePurpose): Inspection {
  const rule = PURPOSE_RULES[purpose];
  const refuse = (error: string): Inspection => ({ ok: false, error });
  if (!bytes.length) return refuse("The file is empty.");
  if (bytes.length > rule.maxBytes) return refuse(`The file is larger than ${rule.maxBytes / MB} MB.`);
  const actual = sniffType(bytes);
  if (!actual || !rule.types.includes(actual)) return refuse(`Unsupported file type. Use ${describeRule(purpose).split(" · ")[0]}.`);
  if (declared.mime !== actual) return refuse("The file content does not match its type.");
  const ext = extensionOf(cleanFileName(declared.name));
  if (!EXTENSIONS[actual].includes(ext)) return refuse("The file name extension does not match its content.");
  if (actual === "application/pdf") {
    const tail = new TextDecoder("latin1").decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
    if (!tail.includes("%%EOF")) return refuse("The PDF is incomplete or damaged.");
    return { ok: true, mime: actual, width: null, height: null };
  }
  const size = imageSize(bytes, actual);
  if (!size) return refuse("The image is damaged or not a valid image.");
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS) {
    return refuse(`The image dimensions are too large (maximum ${MAX_SIDE} px per side, ${MAX_PIXELS / 1_000_000} megapixels).`);
  }
  return { ok: true, mime: actual, ...size };
}

/** Screenshot categories of a trade (P2H adds Annotated chart). */
export const JOURNAL_CATEGORIES = ["Trade chart", "Entry", "Exit", "Analysis", "Annotated chart", "Other"] as const;

export const SOURCE_LABELS = { upload: "Manual upload", mt5_capture: "Automatic MT5 capture" } as const;
export type FileSource = keyof typeof SOURCE_LABELS;

/** What a page knows about a stored file. Never an address: a short-lived one is requested for each view or download. */
export interface StoredFile {
  id: string;
  name: string;
  mime: AttachmentMime;
  size: number;
  uploadedAt: string;
}
