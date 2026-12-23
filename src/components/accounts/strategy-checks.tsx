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
      // An archived strategy is no longer offered for new plans; a plan it already has stays visible and kept.
      items={strategies.filter((s) => !s.archivedAt || assigned.includes(s.id)).map((s) => ({ value: s.id, title: s.archivedAt ? `${s.name} (archived)` : s.name, detail: s.instruments || "Instruments not set" }))}
    />
  );
}
