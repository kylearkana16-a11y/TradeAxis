import type { Account, JournalEntry, JournalImage, Strategy, Trade } from "@/lib/domain/types";
import { IMAGE_TYPES, MEGABYTE, readAsDataUrl } from "@/lib/files";
import { strategyName } from "@/lib/finance/attribution";

export const IMAGE_CATEGORIES = ["Trade chart", "Entry", "Exit", "Analysis", "Other"] as const;
export const MAX_IMAGES = 8;
const MAX_IMAGE_BYTES = 3 * MEGABYTE;

export const isReviewed = (entry: JournalEntry | undefined) => Boolean(entry?.notes || entry?.lesson);

interface SearchData {
  accounts: readonly Account[];
  strategies: readonly Strategy[];
  journal: Record<string, JournalEntry>;
}

/** Matches the trade ID, symbol, strategy and account label; "Unassigned" finds unclassified trades. */
export function searchTrades(trades: readonly Trade[], filter: { query: string; withImages: boolean }, data: SearchData): Trade[] {
  const query = filter.query.toLowerCase().trim();
  return trades.filter((t) => {
    const account = data.accounts.find((a) => a.id === t.account)?.label;
    const text = [t.id, t.symbol, strategyName(data.strategies, t.strategyId), account].join(" ").toLowerCase();
    return text.includes(query) && (!filter.withImages || Boolean(data.journal[t.id]?.images.length));
  });
}

interface ReadOptions {
  category: string;
  /** How many more images the trade can hold. */
  room: number;
  newId: (prefix: string) => string;
  read?: (file: File) => Promise<string>;
}

/** Reads the acceptable files and explains each rejection. */
export async function readTradeImages(files: readonly File[], { category, room, newId, read = readAsDataUrl }: ReadOptions) {
  const images: JournalImage[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (images.length >= room) {
      errors.push(`Maximum ${MAX_IMAGES} images per trade in this preview.`);
      break;
    }
    if (!IMAGE_TYPES.includes(file.type)) errors.push(`${file.name}: unsupported image type.`);
    else if (file.size > MAX_IMAGE_BYTES) errors.push(`${file.name}: exceeds 3 MB.`);
    else {
      try {
        const data = await read(file);
        images.push({ id: newId("image"), name: file.name, data, source: "Manual upload", category, time: new Date().toISOString() });
      } catch {
        errors.push(`${file.name}: could not read image.`);
      }
    }
  }
  return { images, errors };
}
