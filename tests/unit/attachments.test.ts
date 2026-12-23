import { describe, expect, test } from "vitest";
import { cleanFileName, imageSize, inspectFile, MB, PURPOSE_RULES, sniffType } from "@/lib/attachments";

/* Synthetic headers only: enough bytes for the checks, never a real document. */

const bytes = (...parts: (number[] | string | Uint8Array)[]) => {
  const out: number[] = [];
  for (const part of parts) out.push(...(typeof part === "string" ? Array.from(part, (c) => c.charCodeAt(0)) : Array.from(part)));
  return new Uint8Array(out);
};
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16le = (n: number) => [n & 255, (n >>> 8) & 255];
const u24le = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const pad = (n: number) => new Array(n).fill(0);

const png = (w: number, h: number) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32(13), "IHDR", u32(w), u32(h), [8, 6, 0, 0, 0], pad(40));
const jpeg = (w: number, h: number) =>
  bytes([0xff, 0xd8], [0xff, 0xe0], [0, 16], "JFIF", [0], pad(9), [0xff, 0xc0], [0, 17, 8], [(h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255], [3], pad(9), pad(20));
const gif = (w: number, h: number) => bytes("GIF89a", u16le(w), u16le(h), pad(30));
const webp = (w: number, h: number) => bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", u32(10).reverse(), pad(4), u24le(w - 1), u24le(h - 1), pad(20));
const pdf = bytes("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");

describe("content type comes from the bytes", () => {
  test.each([
    ["image/png", png(10, 10)],
    ["image/jpeg", jpeg(10, 10)],
    ["image/gif", gif(10, 10)],
    ["image/webp", webp(10, 10)],
    ["application/pdf", pdf],
  ])("%s", (mime, data) => expect(sniffType(data)).toBe(mime));

  test.each([
    ["SVG", bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ["HTML", bytes("<!DOCTYPE html><script>alert(1)</script>")],
    ["Windows executable", bytes("MZ", pad(60))],
    ["ELF executable", bytes([0x7f], "ELF", pad(20))],
    ["ZIP", bytes("PK", [3, 4], pad(20))],
  ])("%s matches no accepted type", (_, data) => expect(sniffType(data)).toBeNull());

  test("image dimensions come from the header", () => {
    expect(imageSize(png(1920, 1080), "image/png")).toEqual({ width: 1920, height: 1080 });
    expect(imageSize(jpeg(800, 600), "image/jpeg")).toEqual({ width: 800, height: 600 });
    expect(imageSize(gif(64, 32), "image/gif")).toEqual({ width: 64, height: 32 });
    expect(imageSize(webp(300, 200), "image/webp")).toEqual({ width: 300, height: 200 });
  });
});

describe("inspectFile", () => {
  const ok = (data: Uint8Array, name: string, mime: string, purpose: keyof typeof PURPOSE_RULES = "journal") => inspectFile(data, { name, mime }, purpose);

  test("accepts each approved type for its purpose", () => {
    expect(ok(png(100, 50), "chart.png", "image/png")).toEqual({ ok: true, mime: "image/png", width: 100, height: 50 });
    expect(ok(jpeg(100, 50), "entry.JPG", "image/jpeg").ok).toBe(true);
    expect(ok(jpeg(100, 50), "entry.jpeg", "image/jpeg").ok).toBe(true);
    expect(ok(pdf, "receipt.pdf", "application/pdf", "receipt")).toEqual({ ok: true, mime: "application/pdf", width: null, height: null });
    expect(ok(pdf, "cert.pdf", "application/pdf", "certificate").ok).toBe(true);
  });

  test("refuses PDF where only images are approved", () => {
    for (const purpose of ["journal", "strategy", "profile"] as const) expect(ok(pdf, "x.pdf", "application/pdf", purpose).ok).toBe(false);
  });

  test("refuses empty and oversized files at the exact byte limits", () => {
    expect(ok(new Uint8Array(), "x.png", "image/png")).toEqual({ ok: false, error: "The file is empty." });
    const atLimit = new Uint8Array(3 * MB);
    atLimit.set(png(10, 10));
    expect(ok(atLimit, "x.png", "image/png").ok).toBe(true);
    const over = new Uint8Array(3 * MB + 1);
    over.set(png(10, 10));
    expect(ok(over, "x.png", "image/png")).toMatchObject({ ok: false, error: "The file is larger than 3 MB." });
    const profile = new Uint8Array(2 * MB + 1);
    profile.set(png(10, 10));
    expect(ok(profile, "me.png", "image/png", "profile").ok).toBe(false);
    expect(ok(profile, "s.png", "image/png", "strategy").ok).toBe(false);
  });

  test("refuses disguised content and deceptive names", () => {
    // HTML renamed to .png and declared as an image.
    expect(ok(bytes("<html><body>x</body></html>"), "chart.png", "image/png").ok).toBe(false);
    // A real PNG declared as JPEG.
    expect(ok(png(10, 10), "chart.jpg", "image/jpeg")).toMatchObject({ ok: false, error: "The file content does not match its type." });
    // The right content under another extension, or a double extension ending in an executable one.
    expect(ok(png(10, 10), "chart.exe", "image/png")).toMatchObject({ ok: false, error: "The file name extension does not match its content." });
    expect(ok(png(10, 10), "chart.png.exe", "image/png").ok).toBe(false);
    expect(ok(png(10, 10), "chart", "image/png").ok).toBe(false);
    // SVG is refused even when declared honestly.
    expect(ok(bytes("<svg></svg>"), "logo.svg", "image/svg+xml").ok).toBe(false);
  });

  test("refuses malformed images and incomplete PDFs", () => {
    expect(ok(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], pad(4), "JUNK", pad(30)), "x.png", "image/png").ok).toBe(false);
    expect(ok(bytes([0xff, 0xd8, 0xff, 0xd9], pad(20)), "x.jpg", "image/jpeg").ok).toBe(false);
    expect(ok(png(0, 10), "x.png", "image/png").ok).toBe(false);
    expect(ok(bytes("%PDF-1.7\nno end marker"), "x.pdf", "application/pdf", "receipt")).toMatchObject({ ok: false, error: "The PDF is incomplete or damaged." });
  });

  test("refuses decompression bombs before anything decodes them", () => {
    expect(ok(png(20000, 100), "x.png", "image/png").ok).toBe(false);
    expect(ok(png(10000, 10000), "x.png", "image/png").ok).toBe(false);
    expect(ok(png(16384, 2000), "x.png", "image/png").ok).toBe(true);
  });
});

describe("file names are metadata only", () => {
  test.each([
    ["../../etc/passwd.png", "passwd.png"],
    ["..\\..\\windows\\system32\\x.png", "x.png"],
    ["chart\u0000.png", "chart.png"],
    ["  spaced.png  ", "spaced.png"],
    ["..", "file"],
    ["", "file"],
  ])("%j -> %j", (raw, clean) => expect(cleanFileName(raw)).toBe(clean));

  test("long names keep their extension within 255 characters", () => {
    const name = cleanFileName(`${"a".repeat(400)}.png`);
    expect(name).toHaveLength(255);
    expect(name.endsWith(".png")).toBe(true);
  });
});
