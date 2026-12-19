import type { Strategy } from "@/lib/domain/types";

const FIELD = "strategyIds";

export const checkedStrategies = (form: FormData) => form.getAll(FIELD).map(String);

/** Multi-select of planned strategies; read it back with `checkedStrategies`. */
export function StrategyChecks({ strategies, assigned = [] }: { strategies: readonly Strategy[]; assigned?: readonly string[] }) {
  return (
    <div className="strategy-checks">
      {strategies.map((s) => (
        <label key={s.id} className="strategy-check">
          <input type="checkbox" name={FIELD} value={s.id} defaultChecked={assigned.includes(s.id)} />
          <span>
            <strong>{s.name}</strong>
            <span className="subcell">{s.instruments || "Instruments not set"}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
