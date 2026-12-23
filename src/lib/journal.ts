import type { Account, JournalEntry, JournalImage, Strategy, Trade } from "@/lib/domain/types";
import { JOURNAL_CATEGORIES } from "@/lib/attachments";
import { readImages } from "@/lib/files";
import { strategyName } from "@/lib/finance/attribution";

export const IMAGE_CATEGORIES = JOURNAL_CATEGORIES;
export const MAX_IMAGES = 8;

export const isReviewed = (entry: JournalEntry | undefined) => Boolean(entry?.notes || entry?.lesson || entry?.improvements);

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

/** Reads the acceptable files as trade screenshots and explains each rejection. */
export async function readTradeImages(files: readonly File[], { category, room, newId, read }: ReadOptions) {
  const { images, errors } = await readImages(files, {
    room,
    limitMessage: `Maximum ${MAX_IMAGES} images per trade in this preview.`,
    maxMegabytes: 3,
    read,
  });
  const time = new Date().toISOString();
  return {
    images: images.map((image): JournalImage => ({ ...image, id: newId("image"), source: "Manual upload", category, time })),
    errors,
  };
}
