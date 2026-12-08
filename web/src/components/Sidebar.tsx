"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import { useHealth } from "./HealthProvider";
import {
  IconCompare,
  IconGear,
  IconGrid,
  IconHelp,
  IconLibrary,
  IconPlus,
  IconRadar,
  IconReport,
  ShieldLogo,
} from "./icons";
import { cx } from "./ui";

interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  match: (path: string) => boolean;
}

export const SCAN_NAV: NavItem[] = [
  { href: "/", label: "Kontrol Paneli", icon: IconGrid, match: (p) => p === "/" },
  { href: "/scan/new", label: "Yeni Tarama", icon: IconPlus, match: (p) => p === "/scan/new" },
  {
    href: "/scan",
    label: "Canlı Tarama",
    icon: IconRadar,
    match: (p) => p === "/scan" || (p.startsWith("/scan/") && p !== "/scan/new"),
  },
  { href: "/reports", label: "Raporlar", icon: IconReport, match: (p) => p.startsWith("/reports") },
  {
    href: "/templates",
    label: "Şablon Kütüphanesi",
    icon: IconLibrary,
    match: (p) => p.startsWith("/templates"),
  },
  { href: "/compare", label: "Model Karşılaştırma", icon: IconCompare, match: (p) => p.startsWith("/compare") },
];

export const SYSTEM_NAV: NavItem[] = [
  { href: "/settings", label: "Ayarlar", icon: IconGear, match: (p) => p.startsWith("/settings") },
  { href: "/ethics", label: "Etik Kullanım (§11)", icon: IconHelp, match: (p) => p.startsWith("/ethics") },
];

export const ALL_NAV = [...SCAN_NAV, ...SYSTEM_NAV];

function NavSection({ title, items, path, onNavigate }: { title: string; items: NavItem[]; path: string; onNavigate?: () => void }) {
  return (
    <div className="mt-6">
      <p className="px-3 text-[10px] font-semibold tracking-[0.12em] text-slate-500 uppercase">{title}</p>
      <ul className="mt-2 space-y-0.5">
        {items.map(({ href, label, icon: Icon, match }) => {
          const active = match(path);
          return (
            <li key={href}>
              <Link
                href={href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors",
                  active
                    ? "bg-white/[0.07] font-medium text-white before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-indigo-400"
                    : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200",
                )}
              >
                <Icon size={15} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function OllamaStatus() {
  const { health, error, loading } = useHealth();
  const ollama = health?.ollama;
  const host = ollama ? new URL(ollama.url).host : "localhost:11434";

  let dot = "bg-slate-500";
  let title = "Durum kontrol ediliyor…";
  let detail = "";
  if (error) {
    dot = "bg-red-500";
    title = "API'ye ulaşılamıyor";
    detail = "uvicorn çalışıyor mu?";
  } else if (ollama?.reachable) {
    dot = "bg-emerald-400";
    title = "Ollama bağlı";
    detail = `${ollama.models.length} model yüklü`;
  } else if (ollama) {
    dot = "bg-red-500";
    title = "Ollama bağlantısı yok";
    detail = "ollama serve çalışıyor mu?";
  }

  return (
    <div className="rounded-lg border border-white/5 bg-white/[0.04] px-3 py-2.5" title={ollama?.error ?? undefined}>
      <p className="flex items-center gap-2 text-xs font-medium text-slate-100">
        <span className={cx("size-1.5 rounded-full", dot, loading && !health && "animate-pulse")} />
        {title}
      </p>
      <p className="mt-1 font-mono text-[11px] text-slate-400">{host}</p>
      {detail && <p className="text-[11px] text-slate-500">{detail}</p>}
    </div>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="flex h-full flex-col bg-navy-900 px-3 py-4" aria-label="Ana menü">
      <Link href="/" onClick={onNavigate} className="flex items-center gap-2.5 px-2">
        <ShieldLogo size={30} />
        <span>
          <span className="block text-[13px] font-semibold text-white">llm-vuln-scanner</span>
          <span className="block text-[10px] text-slate-500">v0.1.0 · şablon seti 0.1.0</span>
        </span>
      </Link>

      <NavSection title="Tarama" items={SCAN_NAV} path={path} onNavigate={onNavigate} />
      <NavSection title="Sistem" items={SYSTEM_NAV} path={path} onNavigate={onNavigate} />

      <div className="mt-auto pt-4">
        <OllamaStatus />
      </div>
    </nav>
  );
}
