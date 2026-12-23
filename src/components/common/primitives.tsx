import { Check, Clock3, X } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { StatusBadge, type BadgeTone } from "@/components/ui/badge";
import { CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Toggle, type ToggleVariant } from "@/components/ui/toggle";
import { PERSONAL } from "@/lib/mode";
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
    <CardHeader className="panel-head">
      <div className="min-w-0">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </div>
      {children}
    </CardHeader>
  );
}

const BADGE_ICON: Record<string, ReactNode> = {
  Active: <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />,
  Breached: <X aria-hidden="true" />,
  Pending: <Clock3 aria-hidden="true" />,
  Received: <Check aria-hidden="true" />,
  Paid: <Check aria-hidden="true" />,
};

/** Status text with an optional tone override; by default the tone follows the label. */
export function Badge({ label, tone }: { label: string; tone?: BadgeTone }) {
  return (
    <StatusBadge tone={tone} className={tone ? undefined : label.toLowerCase()}>
      {BADGE_ICON[label]}
      {label}
    </StatusBadge>
  );
}

export function StatLine({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="stat-line">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </div>
  );
}

/** "N/A" with its reason as a tooltip and for screen readers. */
export const Missing = ({ reason }: { reason: string }) => (
  <span title={reason}>
    N/A<span className="sr-only">{`. ${reason}`}</span>
  </span>
);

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

/** The texts of the pages describe the demo, so a personal workspace has one of its own. */
export function PageFooter({ children }: { children: ReactNode }) {
  return <div className="footer">{PERSONAL ? "TradeAxis · Private workspace. Accounts, prop firms, financial records, trades, journal notes and strategies are saved; anything else, screenshots included, lasts until this page is closed." : children}</div>;
}

interface TabsProps<T extends string> {
  items: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  variant?: ToggleVariant;
  className?: string;
}

/** Scrolls a section bar sideways when the active tab is outside it, as on small screens. Never moves the page. */
function revealTab(tab: HTMLButtonElement | null) {
  const bar = tab?.parentElement;
  if (!tab || !bar) return;
  const hidden = tab.offsetLeft < bar.scrollLeft || tab.offsetLeft + tab.offsetWidth > bar.scrollLeft + bar.clientWidth;
  if (hidden) bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
}

/** Single choice shown as a segmented control or an underlined section bar. */
export function Tabs<T extends string>({ items, value, onChange, label, variant = "segmented", className }: TabsProps<T>) {
  return (
    <div
      className={cn(
        variant === "segmented"
          ? "flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-subtle p-1"
          : "relative mt-5 mb-4 flex gap-1 overflow-x-auto border-b border-border",
        className,
      )}
      role="group"
      data-scrollbar={variant === "underline" ? "none" : undefined}
      aria-label={label}
    >
      {items.map(([id, name]) => (
        <Toggle
          key={id}
          ref={variant === "underline" && id === value ? revealTab : undefined}
          variant={variant}
          pressed={id === value}
          onPressedChange={() => onChange(id)}
        >
          {name}
        </Toggle>
      ))}
    </div>
  );
}

/** Owner-supplied image held as a data URL or behind a short-lived private address, which next/image cannot optimize. */
export function DataImage({ src, alt, className, onClick, onError }: { src: string; alt: string; className?: string; onClick?: () => void; onError?: () => void }) {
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
  // A private address is a temporary bearer link: no referrer is sent with it.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} referrerPolicy="no-referrer" onError={onError} {...interactive} />;
}
