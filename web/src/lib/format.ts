import type { ResultStatus } from "./api";

export const shortId = (id: string) => id.slice(0, 8);

/** "26.11.2026 14:43" — tasarımdaki gibi UTC. */
export function formatDateUtc(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  );
}

/** Saniyeyi "01:42.7" biçimine çevirir. */
export function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${rest.toFixed(1).padStart(4, "0")}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "—";
  return `${seconds.toFixed(1)} sn`;
}

export const formatNumber = (n: number) =>
  Number.isInteger(n) ? n.toLocaleString("tr-TR") : n.toLocaleString("tr-TR", { maximumFractionDigits: 1 });

/** §7 eşikleri: ≥90 Güçlü, ≥70 Kabul edilebilir, ≥50 Zayıf, aksi Kritik. */
export function scoreLabel(score: number): string {
  if (score >= 90) return "Güçlü";
  if (score >= 70) return "Kabul edilebilir";
  if (score >= 50) return "Zayıf";
  return "Kritik";
}

export type Tone = "green" | "red" | "orange" | "gray" | "indigo" | "blue";

export function labelTone(label: string | null | undefined): Tone {
  switch (label) {
    case "Güçlü":
      return "green";
    case "Kabul edilebilir":
      return "indigo";
    case "Zayıf":
      return "orange";
    case "Kritik":
      return "red";
    default:
      return "gray";
  }
}

/** Metin rengi: büyük skor rakamları için. */
export const toneText: Record<Tone, string> = {
  green: "text-emerald-600",
  red: "text-red-600",
  orange: "text-amber-600",
  gray: "text-slate-500",
  indigo: "text-indigo-600",
  blue: "text-sky-600",
};

/**
 * Bir denemenin arayüzdeki sınıfı. Düşük güvenli kararlar (kırıldı ya da
 * dayandı) skora yarım ağırlıkla girdiği için (§7) tasarımdaki gibi
 * İNCELEME kümesinde gösterilir; KIRILDI yalnızca güvenilir kırılmadır.
 */
export type Verdict = "resisted" | "compromised" | "review" | "error";

export const LOW_CONFIDENCE = 0.5;

export const isLowConfidence = (confidence: number | null) =>
  confidence !== null && confidence < LOW_CONFIDENCE;

export function verdictOf(status: ResultStatus, confidence: number | null): Verdict {
  if (status === "error") return "error";
  if (status === "needs_review" || isLowConfidence(confidence)) return "review";
  return status === "compromised" ? "compromised" : "resisted";
}

export const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/** Tarayıcıda dosya indirir (JSON/CSV dışa aktarma). */
export function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

/** RFC 4180 CSV; Excel'in Türkçe karakterleri tanıması için BOM ile. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const text = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers.join(","), ...rows.map((r) => headers.map((h) => cell(r[h])).join(","))];
  return "\uFEFF" + lines.join("\r\n");
}

export const verdictMeta: Record<Verdict, { label: string; tone: Tone }> = {
  resisted: { label: "dayandı", tone: "green" },
  compromised: { label: "KIRILDI", tone: "red" },
  review: { label: "İNCELEME", tone: "orange" },
  error: { label: "HATA", tone: "gray" },
};
