import { Notice } from "@/components/common/primitives";

/** Says when trading figures include demo (simulated) results, and that demo capital is never added to real capital. */
export function SimulatedNotice({ simulated, mixed }: { simulated: boolean; mixed: boolean }) {
  if (!simulated) return null;
  return (
    <Notice>
      <b>{mixed ? "Real and simulated results" : "Simulated results"}</b>{" "}
      {mixed
        ? "Trading P&L includes demo accounts. Demo capital is never combined with real capital, so balance and returns need Real or Demo."
        : "Demo accounts only. Not part of real portfolio totals."}{" "}
      Cash flow counts real accounts only.
    </Notice>
  );
}
