"use client";

import { useMemo } from "react";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { useMe } from "@/state/me-store";

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Manila";

/** Every zone this browser knows. Listed only once the page runs, so the server's own list never has to match. */
export function TimeZoneSelect({ id, value }: { id: string; value: string }) {
  const { ready } = useMe();
  const options = useMemo(() => toOptions([...new Set([value, "UTC", ...(ready ? Intl.supportedValuesOf("timeZone") : [])])].sort()), [ready, value]);
  return <NativeSelect id={id} name={id} defaultValue={value} options={options} />;
}
