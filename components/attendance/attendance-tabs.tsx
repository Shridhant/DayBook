"use client";

import { useRouter } from "next/navigation";
import { Tabs } from "@/components/ui/tabs";

export type AttendanceTab = "today" | "month";

export function AttendanceTabs({ value, own }: { value: AttendanceTab; own: boolean }) {
  const router = useRouter();
  return (
    <Tabs
      label="Attendance"
      items={[
        { value: "today", label: "Today" },
        { value: "month", label: own ? "My month" : "Month" },
      ]}
      value={value}
      onValueChange={(t) => router.push(t === "today" ? "/admin/attendance" : "/admin/attendance?tab=month")}
    />
  );
}
