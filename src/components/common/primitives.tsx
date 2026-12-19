import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description: string;
  actions?: ReactNode;
}

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        <div className="muted">{description}</div>
      </div>
      {actions}
    </div>
  );
}

export function SectionTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      <div className="line" />
      {children}
    </div>
  );
}

export function PanelHead({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="panel-head">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}

const BADGE_PREFIX: Record<string, string> = {
  Active: "● ",
  Breached: "× ",
  Pending: "◷ ",
  Received: "✓ ",
  Paid: "✓ ",
};

/** Status text with an optional tone override; by default the tone follows the label. */
export function Badge({ label, tone }: { label: string; tone?: "neutral" | "info" | "pending" | "received" | "breached" }) {
  return <span className={cn("badge", tone ?? label.toLowerCase())}>{(BADGE_PREFIX[label] ?? "") + label}</span>;
}

export function StatLine({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="stat-line">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </div>
  );
}

export function DetailPair({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="detail-pair">
      <span className="muted">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function Notice({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("notice", className)}>{children}</div>;
}

export function PageFooter({ children }: { children: ReactNode }) {
  return <div className="footer">{children}</div>;
}

interface TabsProps<T extends string> {
  items: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  variant?: "segmented" | "underline";
}

export function Tabs<T extends string>({ items, value, onChange, label, variant = "segmented" }: TabsProps<T>) {
  return (
    <div className={variant === "segmented" ? "tabs" : "detail-tab-wrap"} role="group" aria-label={label}>
      {items.map(([id, name]) => (
        <button key={id} type="button" className={id === value ? "selected" : ""} aria-pressed={id === value} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** Owner-supplied image held as a data URL, which next/image cannot optimize. */
export function DataImage({ src, alt, className, onClick }: { src: string; alt: string; className?: string; onClick?: () => void }) {
  const interactive = onClick && {
    role: "button",
    tabIndex: 0,
    onClick,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      onClick();
    },
  };
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} {...interactive} />;
}
