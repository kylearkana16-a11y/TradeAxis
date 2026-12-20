import { notFound } from "next/navigation";
import { CalendarMonthView } from "@/components/calendar/calendar-month-view";
import { parseMonth } from "@/lib/analytics/monthly";

export default async function CalendarMonthPage({ params }: { params: Promise<{ month: string }> }) {
  const { month } = await params;
  if (!parseMonth(month)) notFound();
  return <CalendarMonthView month={month} />;
}
