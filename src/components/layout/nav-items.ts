import {
  Award, CalendarDays, ChartColumn, CircleDollarSign, FileText, Import, Landmark, LayoutDashboard, NotebookPen, Route, WalletCards,
} from "lucide-react";

export const NAV_GROUPS = [
  {
    label: "Portfolio",
    items: [
      { name: "Overview", href: "/", icon: LayoutDashboard },
      { name: "Accounts", href: "/accounts", icon: WalletCards },
      { name: "Prop Firms", href: "/prop-firms", icon: Landmark },
      { name: "Finances", href: "/finances", icon: CircleDollarSign },
      { name: "Calendar", href: "/calendar", icon: CalendarDays },
      { name: "Journal", href: "/journal", icon: NotebookPen },
    ],
  },
  {
    label: "Analysis",
    items: [
      { name: "Analytics", href: "/analytics", icon: ChartColumn },
      { name: "Strategies", href: "/strategies", icon: Route },
      { name: "Reports", href: "/reports", icon: FileText },
      { name: "Certificates", href: "/certificates", icon: Award },
    ],
  },
  { label: "Tools", items: [{ name: "Imports", href: "/imports", icon: Import }] },
];

/** Pages reachable outside the sidebar. */
const SETTINGS = { name: "Settings", href: "/settings" };

export function activeItem(pathname: string) {
  return [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS].find(
    ({ href }) => pathname === href || (href !== "/" && pathname.startsWith(`${href}/`)),
  );
}
