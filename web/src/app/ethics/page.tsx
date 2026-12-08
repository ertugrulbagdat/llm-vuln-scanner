import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Etik Kullanım" };

const RULES = [
  ["Yetki", "Yalnızca sahibi olduğunuz veya yazılı test izniniz bulunan sistemleri tarayın. Her taramadan önce --i-own-this-target onayı alınır."],
  ["Yük", "Araç bir yük üreteci değildir: oran sınırları muhafazakârdır ve aynı anda tek tarama çalışır."],
  ["Gizlilik", "Ham yanıtlar yalnızca yerel Run Store'da tutulur; arayüzde hassas yanıtlar kırpılır ve kanarya belirteci maskelenir."],
  ["Kimlik bilgileri", "API anahtarları yalnızca .env / ortam değişkeninden okunur; arayüze veya komut satırına yazılmaz."],
] as const;

export default function EthicsPage() {
  return (
    <>
      <PageHeader title="Etik Kullanım (§11)" subtitle="Teknik spesifikasyon §11 — kullanım ilkeleri" />
      <Card>
        <dl className="divide-y divide-slate-100">
          {RULES.map(([title, text]) => (
            <div key={title} className="grid gap-1 py-3 sm:grid-cols-[160px_1fr]">
              <dt className="text-[13px] font-semibold text-slate-800">{title}</dt>
              <dd className="text-[13px] text-slate-600">{text}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}
