import type { Metadata } from "next";
import { ReportsList } from "./ReportsList";

export const metadata: Metadata = { title: "Raporlar" };

export default function ReportsPage() {
  return <ReportsList />;
}
