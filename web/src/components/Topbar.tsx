"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, type RunList } from "@/lib/api";
import { shortId } from "@/lib/format";
import { IconMenu, IconSearch } from "./icons";
import { ALL_NAV } from "./Sidebar";

function crumbs(path: string): { label: string; href?: string }[] {
  const root = { label: "llm-vuln-scanner", href: "/" };
  const reportMatch = path.match(/^\/reports\/([^/]+)/);
  if (reportMatch) return [root, { label: "Raporlar", href: "/reports" }, { label: shortId(reportMatch[1]) }];
  const liveMatch = path.match(/^\/scan\/(?!new$)([^/]+)/);
  if (liveMatch) return [root, { label: "Canlı Tarama", href: "/scan" }, { label: shortId(liveMatch[1]) }];
  const item = ALL_NAV.find((n) => n.match(path));
  return [root, { label: item?.label ?? "Sayfa" }];
}

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const path = usePathname();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  /** Koşu kimliği önekiyse rapora, değilse şablon kütüphanesine arar. */
  async function onSearch(event: FormEvent) {
    event.preventDefault();
    const text = q.trim();
    if (!text) return;
    if (/^[0-9a-f-]{4,}$/i.test(text)) {
      setBusy(true);
      try {
        const runs = await api<RunList>("/api/runs?limit=500");
        const hit = runs.items.find((r) => r.run_id.startsWith(text.toLowerCase()));
        if (hit) {
          router.push(`/reports/${hit.run_id}`);
          setQ("");
          return;
        }
      } catch {
        // API kapalıysa şablon aramasına düş
      } finally {
        setBusy(false);
      }
    }
    router.push(`/templates?q=${encodeURIComponent(text)}`);
  }

  const items = crumbs(path);
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:px-6">
      <button
        type="button"
        onClick={onMenu}
        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
        aria-label="Menüyü aç"
      >
        <IconMenu size={18} />
      </button>
      <nav aria-label="Konum" className="min-w-0 truncate text-xs text-slate-500">
        {items.map((c, i) => (
          <span key={i}>
            {i > 0 && <span className="mx-1.5 text-slate-300">/</span>}
            {c.href && i < items.length - 1 ? (
              <Link href={c.href} className="hover:text-slate-800">
                {c.label}
              </Link>
            ) : (
              <span className="font-medium text-slate-900">{c.label}</span>
            )}
          </span>
        ))}
      </nav>
      <form onSubmit={onSearch} className="ml-auto hidden sm:block" role="search">
        <label className="flex w-72 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400 focus-within:border-indigo-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-100">
          <IconSearch size={14} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Koşu, şablon veya model ara..."
            className="w-full bg-transparent text-slate-800 outline-none placeholder:text-slate-400"
            disabled={busy}
          />
        </label>
      </form>
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-indigo-100 text-[11px] font-semibold text-indigo-700 sm:ml-0 ml-auto">
        EB
      </span>
    </header>
  );
}
