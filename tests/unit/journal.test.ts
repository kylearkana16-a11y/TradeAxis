import { expect, test } from "vitest";
import { attributeTrades } from "@/lib/finance/attribution";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureStrategies as strategies } from "@/lib/fixtures/strategies";
import { fixtureTrades } from "@/lib/fixtures/trades";
import { MAX_IMAGES, readTradeImages, searchTrades } from "@/lib/journal";

const image = { id: "i", name: "a.png", data: "data:image/png;base64,", source: "Manual upload", category: "Entry", time: "" };
const data = { accounts, strategies, journal: { "T-1001": { notes: "", lesson: "", images: [image] } } };
const trades = attributeTrades(fixtureTrades, { "T-1002": null }, strategies);
const ids = (query: string, withImages = false) => searchTrades(trades, { query, withImages }, data).map((t) => t.id);

test("search covers trade ID, symbol, strategy and account, and finds Unassigned trades", () => {
  expect(ids(" t-1001 ")).toEqual(["T-1001"]);
  expect(ids("unassigned")).toEqual(["T-1002"]);
  expect(ids("")).toHaveLength(fixtureTrades.length);
  expect(ids("usdjpy")).toHaveLength(fixtureTrades.filter((t) => t.symbol === "USDJPY").length);
  expect(ids(accounts.find((a) => a.id === "edge")!.label.toLowerCase())).toHaveLength(6);
  expect(ids("", true)).toEqual(["T-1001"]);
  expect(ids("T-1002", true)).toEqual([]);
});

const file = (name: string, type = "image/png", size = 10) => ({ name, type, size }) as File;
const read = async (f: File) => {
  if (f.name === "broken.png") throw new Error("Invalid file content");
  return `data:${f.type};base64,`;
};
const options = { category: "Exit", room: MAX_IMAGES, newId: (prefix: string) => prefix, read };

test("rejected images are explained and the rest keep their category", async () => {
  const files = [file("a.svg", "image/svg+xml"), file("big.png", "image/png", 3 * 1024 * 1024 + 1), file("broken.png"), file("ok.webp", "image/webp")];
  const { images, errors } = await readTradeImages(files, options);
  expect(images).toMatchObject([{ name: "ok.webp", category: "Exit", source: "Manual upload" }]);
  expect(errors).toEqual(["a.svg: unsupported image type.", "big.png: exceeds 3 MB.", "broken.png: could not read image."]);
});

test("a trade never exceeds the image limit", async () => {
  const { images, errors } = await readTradeImages([file("1.png"), file("2.png"), file("3.png")], { ...options, room: 2 });
  expect(images).toHaveLength(2);
  expect(errors).toEqual(["Maximum 8 images per trade in this preview."]);
});
