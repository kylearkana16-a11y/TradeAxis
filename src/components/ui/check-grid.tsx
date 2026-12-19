interface CheckGridProps {
  /** Shared form name; read the choice back with `FormData.getAll`. */
  name: string;
  items: readonly { value: string; title: string; detail: string }[];
  checked: readonly string[];
}

/** Multi-select shown as a grid of labelled checkboxes. */
export function CheckGrid({ name, items, checked }: CheckGridProps) {
  return (
    <div className="strategy-checks">
      {items.map((item) => (
        <label key={item.value} className="strategy-check">
          <input type="checkbox" name={name} value={item.value} defaultChecked={checked.includes(item.value)} />
          <span>
            <strong>{item.title}</strong>
            <span className="subcell">{item.detail}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
