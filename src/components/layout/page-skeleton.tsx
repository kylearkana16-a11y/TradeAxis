import type { ReactNode } from "react";
import { MetricGrid } from "@/components/common/metrics";
import { Card, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { activeItem } from "./nav-items";

const Back = () => <Skeleton className="mb-[15px] h-8 w-[124px]" />;

function Heading({ icon, children }: { icon?: boolean; children?: ReactNode }) {
  return (
    <div className="heading">
      <div className="flex items-center gap-3">
        {icon && <Skeleton className="size-12 shrink-0" />}
        <div>
          <Skeleton className="h-7 w-[200px]" />
          <Skeleton className="mt-2 h-[17px] w-[260px] max-w-full" />
        </div>
      </div>
      {children}
    </div>
  );
}

const Metrics = () => (
  <MetricGrid>
    {[0, 1, 2, 3].map((i) => (
      <Card key={i} className="metric h-[98px] px-4 py-3.5 min-[1201px]:h-[111px] min-[1201px]:px-5 min-[1201px]:py-4">
        <Skeleton className="h-4 w-24 max-w-full" />
        <Skeleton className="mt-2 h-6 w-32 max-w-full min-[1201px]:h-8" />
        <Skeleton className="mt-2 h-3.5 w-28 max-w-full" />
      </Card>
    ))}
  </MetricGrid>
);

const TabBar = () => <Skeleton className="mt-5 mb-4 h-[41px] w-full max-w-[620px]" />;

function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <Card className={cn("panel page-panel", className)}>
      <CardHeader className="panel-head">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-8 w-32" />
      </CardHeader>
      <div className="px-4 pb-4 min-[851px]:px-5">{children}</div>
    </Card>
  );
}

const Chart = () => <Panel><Skeleton className="h-[330px]" /></Panel>;

const Rows = ({ count = 6 }: { count?: number }) => (
  <Panel>
    <div className="grid gap-3">{Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-9" />)}</div>
  </Panel>
);

const Calendar = () => (
  <Panel>
    <div className="grid grid-cols-8 gap-1">{Array.from({ length: 40 }, (_, i) => <Skeleton key={i} className="h-[76px] rounded-sm min-[601px]:h-[88px]" />)}</div>
  </Panel>
);

const Cards = () => (
  <div className="cash-separated">
    {[0, 1].map((i) => (
      <Card key={i} className="panel info-card grid gap-4">{[0, 1, 2, 3, 4].map((j) => <Skeleton key={j} className="h-6" />)}</Card>
    ))}
  </div>
);

/** Skeleton of the page at a path, in the order and sizes of that page. */
function layoutOf(path: string): ReactNode {
  const [, section, id, detail] = path.split("/");
  if (section === "accounts" && id && id !== "connections") {
    return <><Back /><Heading icon><Skeleton className="h-9 w-[180px]" /></Heading><Skeleton className="mb-3.5 h-[41px] max-[600px]:h-[59px]" /><Skeleton className="mb-3.5 h-9 w-[270px]" /><Metrics /><TabBar /><Chart /></>;
  }
  if (section === "strategies" && id) {
    return <><Back /><Heading icon /><Skeleton className="h-9 w-full max-w-[620px] max-[850px]:h-[84px] max-[600px]:h-[124px]" /><TabBar /><Metrics /><Chart /></>;
  }
  if (section === "journal" && id) return <><Back /><Heading /><Metrics /><Panel><Skeleton className="h-[72px]" /></Panel><Cards /></>;
  if (section === "calendar" && id === "month" && detail) return <><Back /><Heading /><Metrics /><Calendar /></>;
  if (section === "calendar" && id) {
    return <><Back /><Heading><Skeleton className="h-9 w-[190px]" /></Heading><Skeleton className="mt-5 mb-3 h-5 w-48" /><Metrics /><Cards /><Rows count={3} /></>;
  }
  if (section === "calendar") return <><Heading /><Skeleton className="h-[59px] max-[600px]:h-[115px]" /><Calendar /></>;
  if (section === "accounts" || section === "strategies" || section === "imports" || section === "certificates") return <><Heading /><Rows /></>;
  if (section === "settings" || section === "reports") return <><Heading /><Cards /></>;
  if (section === "journal" || section === "prop-firms" || section === "finances") return <><Heading /><Metrics /><Rows /></>;
  return <><Heading /><Metrics /><Chart /></>;
}

const DETAIL: Record<string, string> = { accounts: "account", strategies: "strategy", journal: "trade", calendar: "calendar" };

/**
 * Covers the page that is being left, from the top of the visible area. That page keeps its place underneath: taking it away would move the
 * scroll position that the browser restores on Back.
 */
export function PageSkeleton({ href }: { href: string }) {
  const path = href.split("?")[0];
  const [, section, id] = path.split("/");
  const name = (id && DETAIL[section]) || activeItem(path)?.name || "page";
  return (
    <div data-nav-skeleton data-slot="page-skeleton" className="page-skeleton">
      <div>
        <p role="status" className="sr-only">{`Loading ${name}`}</p>
        <div aria-hidden="true">{layoutOf(path)}</div>
      </div>
    </div>
  );
}
