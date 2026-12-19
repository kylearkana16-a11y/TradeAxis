import { createLucideIcon } from "lucide-react";

const rect = (key: string, x: number, y: number, width: number, height: number, rx: number) =>
  ["rect", { key, x, y, width, height, rx }] as ["rect", Record<string, string>] & ["rect", { key: string; x: number; y: number; width: number; height: number; rx: number }];
const path = (d: string) => ["path", { d, key: d }] as ["path", { d: string; key: string }];
const circle = (key: string, cx: number, cy: number, r: number) =>
  ["circle", { key, cx, cy, r }] as ["circle", Record<string, string>] & ["circle", { key: string; cx: number; cy: number; r: number }];

/** The approved V13 glyphs, expressed as Lucide-compatible icons. */
const icons = {
  overview: createLucideIcon("axis-overview", [
    rect("a", 3.5, 3.5, 7, 7, 1.3), rect("b", 13.5, 3.5, 7, 7, 1.3), rect("c", 3.5, 13.5, 7, 7, 1.3), rect("d", 13.5, 13.5, 7, 7, 1.3),
  ]),
  accounts: createLucideIcon("axis-accounts", [rect("a", 3, 5, 18, 14, 2.5), path("M3 9h18M7 14h4m-4 3h7")]),
  firms: createLucideIcon("axis-firms", [path("M4 20h16M6 20V8l6-4 6 4v12M10 20v-4h4v4M9 10h1m4 0h1m-6 3h1m4 0h1")]),
  finances: createLucideIcon("axis-finances", [
    rect("a", 3.5, 5, 17, 14, 2), path("M14.5 10.2h-3.2a2 2 0 1 0 0 4h1.4a2 2 0 1 0 0-4M12 8v2.2m0 4V16"),
  ]),
  calendar: createLucideIcon("axis-calendar", [
    rect("a", 3, 5, 18, 16, 2), path("M7 3v4m10-4v4M3 10h18m-13 4h1m3 0h1m3 0h1m-9 3h1m3 0h1"),
  ]),
  journal: createLucideIcon("axis-journal", [
    path("M5 4h13a1.5 1.5 0 0 1 1.5 1.5V20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 13h14.5M8 8h7m-7 3h5"),
  ]),
  analytics: createLucideIcon("axis-analytics", [path("M4 4v16h16M8 16v-4m4 4V8m4 8v-6m4 6V5")]),
  strategies: createLucideIcon("axis-strategies", [
    path("M3.5 18.5l5-6 4 3 7-9M15 6.5h4.5V11"), circle("a", 8.5, 12.5, 1.2), circle("b", 12.5, 15.5, 1.2),
  ]),
  reports: createLucideIcon("axis-reports", [path("M6 3.5h8l4 4V20.5H6zM14 3.5v4h4M9 11h6m-6 3h6m-6 3h4")]),
  certificates: createLucideIcon("axis-certificates", [
    path("M6 4h12v11H6zM9 8h6m-6 3h4"), circle("a", 15.5, 15.5, 3), path("M14 18l-.5 3 2-1 2 1-.5-3"),
  ]),
  imports: createLucideIcon("axis-imports", [path("M12 3.5v12m-4-4 4 4 4-4M4 16v3a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-3")]),
};

export const SunIcon = createLucideIcon("axis-sun", [
  circle("a", 12, 12, 4), path("M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"),
]);
export const MoonIcon = createLucideIcon("axis-moon", [path("M20 15A8.7 8.7 0 0 1 9 4a8.5 8.5 0 1 0 11 11z")]);

export const NAV_GROUPS = [
  {
    label: "Portfolio",
    items: [
      { name: "Overview", href: "/", icon: icons.overview },
      { name: "Accounts", href: "/accounts", icon: icons.accounts },
      { name: "Prop Firms", href: "/prop-firms", icon: icons.firms },
      { name: "Finances", href: "/finances", icon: icons.finances },
      { name: "Calendar", href: "/calendar", icon: icons.calendar },
      { name: "Journal", href: "/journal", icon: icons.journal },
    ],
  },
  {
    label: "Analysis",
    items: [
      { name: "Analytics", href: "/analytics", icon: icons.analytics },
      { name: "Strategies", href: "/strategies", icon: icons.strategies },
      { name: "Reports", href: "/reports", icon: icons.reports },
      { name: "Certificates", href: "/certificates", icon: icons.certificates },
    ],
  },
  { label: "Tools", items: [{ name: "Imports", href: "/imports", icon: icons.imports }] },
];

/** Pages reachable outside the sidebar. */
const SETTINGS = { name: "Settings", href: "/settings" };

export function activeItem(pathname: string) {
  return [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS].find(
    ({ href }) => pathname === href || (href !== "/" && pathname.startsWith(`${href}/`)),
  );
}
