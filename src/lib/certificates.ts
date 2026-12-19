import { isValidIsoDate } from "@/lib/dates";
import type { Account, Certificate } from "@/lib/domain/types";
import { IMAGE_TYPES, MEGABYTE, readAsDataUrl } from "@/lib/files";

export const CERTIFICATE_TYPES = [
  "Funded account certificate",
  "Evaluation passed certificate",
  "Payout certificate",
  "Trading performance proof",
  "Other evidence",
];
export const CERTIFICATE_ACCEPT = [...IMAGE_TYPES, "application/pdf"].join(",");
export const MAX_CERTIFICATE_MB = 3;

/** Leading bytes of each accepted format, base64-encoded. The declared type alone only reflects the file name. */
const SIGNATURES: Record<string, string> = {
  "image/png": "iVBORw0KGgo",
  "image/jpeg": "/9j/",
  "image/webp": "UklGR",
  "image/gif": "R0lGOD",
  "application/pdf": "JVBERi0",
};

export interface CertificateInput {
  title: string;
  type: string;
  account: string;
  date: string;
  notes: string;
  file: File | null;
}

type Result = { error: string } | { certificate: Certificate };

export async function buildCertificate(
  { file, ...input }: CertificateInput,
  accounts: readonly Account[],
  newId: (prefix: string) => string,
  read: (file: File) => Promise<string> = readAsDataUrl,
): Promise<Result> {
  const complete =
    input.title && isValidIsoDate(input.date) && CERTIFICATE_TYPES.includes(input.type) && accounts.some((a) => a.id === input.account);
  if (!file?.name || !complete) return { error: "Complete the required fields." };
  if (!Object.hasOwn(SIGNATURES, file.type) || file.size > MAX_CERTIFICATE_MB * MEGABYTE) {
    return { error: `Choose a valid image or PDF up to ${MAX_CERTIFICATE_MB} MB.` };
  }
  try {
    const data = await read(file);
    if (!data.startsWith(`data:${file.type};base64,${SIGNATURES[file.type]}`)) {
      return { error: "The file content is not a valid image or PDF." };
    }
    return { certificate: { id: newId("C"), ...input, filename: file.name, mime: file.type, data } };
  } catch {
    return { error: "Could not read certificate file." };
  }
}

/** `account` and `type` are "all" or an exact value. */
export const filterCertificates = (certificates: readonly Certificate[], account: string, type: string) =>
  certificates.filter((c) => (account === "all" || c.account === account) && (type === "all" || c.type === type));

export const isImageCertificate = (c: Certificate) => c.mime.startsWith("image/");
