import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { TemplateLibrary } from "./TemplateLibrary";

export const metadata: Metadata = { title: "Şablon Kütüphanesi" };

export default function TemplatesPage() {
  // useSearchParams (?q=, ?id=) istemci tarafında okunur; Suspense sınırı zorunlu.
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <TemplateLibrary />
    </Suspense>
  );
}
