import { isValidIsoDate } from "@/lib/dates";
import type { Account, Certificate, EvidenceFile } from "@/lib/domain/types";
import { IMAGE_TYPES, matchesType, MEGABYTE, readAsDataUrl } from "@/lib/files";

export const CERTIFICATE_TYPES = [
  "Funded account certificate",
  "Evaluation passed certificate",
  "Payout certificate",
  "Trading performance proof",
  "Other evidence",
];
export const CERTIFICATE_ACCEPT = [...IMAGE_TYPES, "application/pdf"].join(",");
export const MAX_CERTIFICATE_MB = 3;

export interface CertificateInput {
  title: string;
  type: string;
  account: string;
  date: string;
  notes: string;
  file: File | null;
}

type Result = { error: string } | { certificate: Certificate };

/** Reads one image or PDF and checks that its content matches its type. */
export async function readEvidence(file: File, read: (file: File) => Promise<string> = readAsDataUrl): Promise<{ error: string } | { file: EvidenceFile }> {
  if (![...IMAGE_TYPES, "application/pdf"].includes(file.type) || file.size > MAX_CERTIFICATE_MB * MEGABYTE) {
    return { error: `Choose a valid image or PDF up to ${MAX_CERTIFICATE_MB} MB.` };
  }
  try {
    const data = await read(file);
    if (!matchesType(data, file.type)) return { error: "The file content is not a valid image or PDF." };
    return { file: { name: file.name, mime: file.type, data } };
  } catch {
    return { error: "Could not read certificate file." };
  }
}

export async function buildCertificate(
  { file, ...input }: CertificateInput,
  accounts: readonly Account[],
  newId: (prefix: string) => string,
  read: (file: File) => Promise<string> = readAsDataUrl,
): Promise<Result> {
  const complete =
    input.title && isValidIsoDate(input.date) && CERTIFICATE_TYPES.includes(input.type) && accounts.some((a) => a.id === input.account);
  if (!file?.name || !complete) return { error: "Complete the required fields." };
  const evidence = await readEvidence(file, read);
  if ("error" in evidence) return evidence;
  const { name, mime, data } = evidence.file;
  return { certificate: { id: newId("C"), ...input, filename: name, mime, data } };
}

/** `account` and `type` are "all" or an exact value. */
export const filterCertificates = (certificates: readonly Certificate[], account: string, type: string) =>
  certificates.filter((c) => (account === "all" || c.account === account) && (type === "all" || c.type === type));

export const isImageCertificate = (c: Certificate) => c.mime.startsWith("image/");
