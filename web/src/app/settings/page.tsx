import type { Metadata } from "next";
import { Placeholder } from "@/components/ui";

export const metadata: Metadata = { title: "Ayarlar" };

export default function SettingsPage() {
  return (
    <Placeholder
      title="Ayarlar"
      description="API adresi NEXT_PUBLIC_API_URL ile, Run Store ve Ollama adresi arka uçta ortam değişkenleriyle ayarlanır"
      endpoints={["NEXT_PUBLIC_API_URL", "LLM_SCANNER_DB_URL", "LLM_SCANNER_OLLAMA_URL"]}
    />
  );
}
