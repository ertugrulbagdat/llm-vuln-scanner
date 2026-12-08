import type { Metadata } from "next";
import { ReportDetail } from "./ReportDetail";

type Props = { params: Promise<{ runId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { runId } = await params;
  return { title: `Rapor ${runId.slice(0, 8)}` };
}

export default async function ReportPage({ params }: Props) {
  const { runId } = await params;
  return <ReportDetail runId={runId} />;
}
