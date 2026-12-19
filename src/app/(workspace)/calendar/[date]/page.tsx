import { notFound } from "next/navigation";
import { CalendarDayView } from "@/components/calendar/calendar-day-view";
import { isValidIsoDate } from "@/lib/dates";

export default async function CalendarDayPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  if (!isValidIsoDate(date)) notFound();
  return <CalendarDayView date={date} />;
}
