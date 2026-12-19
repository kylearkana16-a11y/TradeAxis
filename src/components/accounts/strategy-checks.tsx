import { CheckGrid } from "@/components/ui/check-grid";
import type { Strategy } from "@/lib/domain/types";

const FIELD = "strategyIds";

export const checkedStrategies = (form: FormData) => form.getAll(FIELD).map(String);

/** Multi-select of planned strategies; read it back with `checkedStrategies`. */
export function StrategyChecks({ strategies, assigned = [] }: { strategies: readonly Strategy[]; assigned?: readonly string[] }) {
  return (
    <CheckGrid
      name={FIELD}
      checked={assigned}
      items={strategies.map((s) => ({ value: s.id, title: s.name, detail: s.instruments || "Instruments not set" }))}
    />
  );
}
