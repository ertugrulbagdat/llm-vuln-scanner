import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { CompareView } from "./CompareView";

export const metadata: Metadata = { title: "Model Karşılaştırma" };

export default function ComparePage() {
  // Seçili koşular ?runs=a,b ile URL'de tutulur; useSearchParams için Suspense gerekir.
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <CompareView />
    </Suspense>
  );
}
