import { expect, test } from "vitest";
import type { CashRecord, ExchangeRate, Settlement, Settlements } from "@/lib/domain/types";
import { propCash } from "@/lib/finance/cash";
import { rateBook, toReportingCash } from "@/lib/finance/fx";
import { applySettlements, buildReceipt, buildReversal, payoutProgress } from "@/lib/finance/settlement";
import { fixtureCash } from "@/lib/fixtures/cash";

/**
 * P2G-R payout settlement under a non-USD reporting currency. A payout is requested, received and checked in its own currency (USD);
 * the reporting currency only converts what is shown, each receipt at the rate of its own received date. Every expected value is worked
 * out by hand in the comments.
 */
const REQUESTED = "2026-11-05";
const FIRST = "2026-11-12";
const SECOND = "2026-11-19";
const TODAY = "2026-11-30";
const NOW = "2026-11-30T10:00:00.000Z";

const rate = (quote: string, date: string, value: string): ExchangeRate => ({
  id: `USD-${quote}-${date}`, base: "USD", quote, date, rate: value, source: "Test sheet", createdAt: NOW,
});
// 1 USD = 0.80 EUR on the request and first receipt dates, 0.90 EUR on the second; 1 USD = 56 / 57 / 58 PHP.
const book = rateBook([
  rate("EUR", REQUESTED, "0.8000000000"), rate("EUR", FIRST, "0.8000000000"), rate("EUR", SECOND, "0.9000000000"),
  rate("PHP", REQUESTED, "56.0000000000"), rate("PHP", FIRST, "57.0000000000"), rate("PHP", SECOND, "58.0000000000"),
]);

const template = fixtureCash.find((r) => r.group === "pending")!;
const pending: CashRecord = { ...template, id: "P-USD", amount: 1000, currency: "USD", date: REQUESTED, requested: undefined, fxRateId: undefined };
const stored: CashRecord[] = [pending];

const receive = (id: string, amount: string, receivedDate: string, settlements: Settlements) =>
  buildReceipt(pending.id, { id, amount, receivedDate, recordId: "", reference: "", notes: "" }, stored, settlements, TODAY, NOW);
const add = (settlements: Settlements, receipt: Settlement): Settlements => ({ [pending.id]: [...(settlements[pending.id] ?? []), receipt] });
const ok = (result: ReturnType<typeof receive>) => {
  if ("error" in result) throw new Error(result.error);
  return result.receipt;
};
/** What the pages show: receipts applied first, then converted, each at its own date. */
const shown = (settlements: Settlements, currency: string) => toReportingCash(applySettlements(stored, settlements), book, currency);
const native = (settlements: Settlements) => payoutProgress(pending, settlements[pending.id], stored);

test("USD 1000 requested, EUR reporting: received in two USD parts, an overpayment refused, converted at each receipt's own date", () => {
  const before = structuredClone(stored);
  // Display equivalent of the request: 1000 × 0.80 = EUR 800.
  const [request] = shown({}, "EUR");
  expect(request).toMatchObject({ amount: 800, currency: "EUR", fx: { status: "converted", from: "USD", to: "EUR", date: REQUESTED, originalAmount: 1000 } });
  expect(request.native).toMatchObject({ amount: 1000, currency: "USD" });

  // USD 600 received: native received 600, outstanding 400; converted received 600 × 0.80 = EUR 480; pending 400 × 0.80 = EUR 320.
  let settlements = add({}, ok(receive("R-1", "600", FIRST, {})));
  expect(settlements[pending.id][0]).toMatchObject({ amount: 600, receivedDate: FIRST });
  expect(native(settlements)).toMatchObject({ requested: 1000, received: 600, outstanding: 400, status: "Partially Received" });
  expect(propCash(shown(settlements, "EUR"), "EUR")).toMatchObject({ payouts: 480, pending: 320 });

  // USD 500 more is above the native outstanding USD 400 (EUR 320 converted is never what is checked): refused.
  expect(receive("R-2", "500", SECOND, settlements)).toEqual({ error: "This is more than the outstanding $400.00. An overpayment needs its own reconciliation." });
  // USD 400.01 is refused too; exactly USD 400 is accepted, whatever the reporting currency.
  expect(receive("R-2", "400.01", SECOND, settlements)).toHaveProperty("error");
  settlements = add(settlements, ok(receive("R-2", "400", SECOND, settlements)));
  expect(native(settlements)).toMatchObject({ requested: 1000, received: 1000, outstanding: 0, status: "Fully Received" });

  // Each receipt at its own received date: EUR 600 × 0.80 + 400 × 0.90 = 480 + 360 = 840 (not 1000 × 0.80 = 800).
  const eur = shown(settlements, "EUR").filter((r) => r.receiptOf === pending.id);
  expect(eur.map((r) => [r.date, r.native?.amount, r.amount])).toEqual([[FIRST, 600, 480], [SECOND, 400, 360]]);
  expect(propCash(shown(settlements, "EUR"), "EUR")).toMatchObject({ payouts: 840, pending: 0 });
  // PHP: 600 × 57 + 400 × 58 = 34,200 + 23,200 = 57,400. USD: the native 1000, no rate.
  expect(propCash(shown(settlements, "PHP"), "PHP")).toMatchObject({ payouts: 57_400, pending: 0 });
  expect(propCash(shown(settlements, "USD"), "USD")).toMatchObject({ payouts: 1000, pending: 0 });

  // Switching the reporting currency changes neither the payout nor its receipts.
  expect(stored).toEqual(before);
  expect(settlements[pending.id].map((s) => [s.amount, s.receivedDate])).toEqual([[600, FIRST], [400, SECOND]]);
  expect(native(settlements)).toMatchObject({ requested: 1000, received: 1000, outstanding: 0 });
});

test("other receipt-date rates: the converted total follows each receipt's date, the native amounts never move", () => {
  // USD 600 on the 19th (0.90) and USD 400 on the 12th (0.80): EUR 540 + 320 = 860; PHP 600 × 58 + 400 × 57 = 34,800 + 22,800 = 57,600.
  let settlements = add({}, ok(receive("R-1", "600", SECOND, {})));
  settlements = add(settlements, ok(receive("R-2", "400", FIRST, settlements)));
  expect(propCash(shown(settlements, "EUR"), "EUR").payouts).toBe(860);
  expect(propCash(shown(settlements, "PHP"), "PHP").payouts).toBe(57_600);
  expect(propCash(shown(settlements, "USD"), "USD").payouts).toBe(1000);
  expect(native(settlements)).toMatchObject({ received: 1000, outstanding: 0 });
});

test("reversals keep their treatment under a non-USD reporting currency", () => {
  let settlements = add({}, ok(receive("R-1", "600", FIRST, {})));
  settlements = add(settlements, ok(receive("R-2", "400", SECOND, settlements)));
  const reverse = (index: number, kind: string, date = "") => {
    const list = settlements[pending.id];
    const built = buildReversal(list[index], { kind, reason: "Test", date }, TODAY, NOW);
    if ("error" in built) throw new Error(built.error);
    settlements = { [pending.id]: list.map((s, i) => (i === index ? { ...s, reversal: built.reversal } : s)) };
  };
  // Recording error on the USD 400: it never counts; USD 400 is outstanding again; EUR received 480, pending 400 × 0.80 = 320.
  reverse(1, "error");
  expect(native(settlements)).toMatchObject({ received: 600, outstanding: 400 });
  expect(propCash(shown(settlements, "EUR"), "EUR")).toMatchObject({ payouts: 480, pending: 320 });
  // USD 600 returned on the 19th: the receipt stays on the 12th (+EUR 480), the return counts on the 19th (−600 × 0.90 = −EUR 540).
  reverse(0, "returned", SECOND);
  const eur = shown(settlements, "EUR").filter((r) => r.receiptOf === pending.id);
  expect(eur.map((r) => [r.date, r.native?.amount, r.amount])).toEqual([[FIRST, 600, 480], [SECOND, -600, -540]]);
  expect(propCash(shown(settlements, "EUR"), "EUR").payouts).toBe(-60);
  // PHP: 600 × 57 − 600 × 58 = −600. USD: 600 − 600 = 0.
  expect(propCash(shown(settlements, "PHP"), "PHP").payouts).toBe(-600);
  expect(propCash(shown(settlements, "USD"), "USD").payouts).toBe(0);
  expect(settlements[pending.id].map((s) => [s.amount, s.reversal?.kind])).toEqual([[600, "returned"], [400, "error"]]);
});
