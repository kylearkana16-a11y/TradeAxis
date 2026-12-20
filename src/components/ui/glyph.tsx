import { ChevronLeft, ChevronRight, Download, Minus, Plus, X } from "lucide-react";

const ICONS = { "+": Plus, "−": Minus, "‹": ChevronLeft, "›": ChevronRight, "↓": Download, "✕": X };

/** Lucide icon for a symbol in a control's label. The symbol itself stays in the accessible name. */
export function Glyph({ char }: { char: keyof typeof ICONS }) {
  const Icon = ICONS[char];
  return (
    <>
      <span className="sr-only">{char}</span>
      <Icon aria-hidden="true" />
    </>
  );
}
