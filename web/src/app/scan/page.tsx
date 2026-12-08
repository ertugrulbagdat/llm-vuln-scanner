"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { IconPlus } from "@/components/icons";
import { ApiErrorNotice, buttonClass, Card, PageHeader, Skeleton } from "@/components/ui";
import type { RunList } from "@/lib/api";
import { formatDateUtc, shortId } from "@/lib/format";
import { useApi } from "@/lib/useApi";

/** Menüdeki "Canlı Tarama": çalışan bir koşu varsa ona yönlendirir. */
export default function LiveScanIndexPage() {
  const router = useRouter();
  const runs = useApi<RunList>("/api/runs?limit=20", { refreshMs: 3_000 });
  const live = runs.data?.items.find((r) => r.live);

  useEffect(() => {
    if (live) router.replace(`/scan/${live.run_id}`);
  }, [live, router]);

  const latest = runs.data?.items[0];
  return (
    <>
      <PageHeader title="Canlı Tarama" subtitle="Bu API sürecinde çalışan taramalar burada izlenir" />
      {runs.error && <ApiErrorNotice error={runs.error} onRetry={runs.reload} />}
      <Card>
        {!runs.data || live ? (
          <Skeleton className="h-32" />
        ) : (
          <div className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">Şu anda çalışan bir tarama yok.</p>
            <p className="max-w-md text-xs text-slate-500">
              Yeni bir tarama başlatın; sayfa her 3 saniyede kontrol eder ve bir tarama başladığında otomatik olarak
              ona geçer.
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <Link href="/scan/new" className={buttonClass("primary")}>
                <IconPlus size={14} /> Yeni Tarama
              </Link>
              {latest && (
                <Link href={`/scan/${latest.run_id}`} className={buttonClass("secondary")}>
                  Son koşuyu yeniden oynat ({shortId(latest.run_id)} · {formatDateUtc(latest.started_at)})
                </Link>
              )}
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
