import Link from "next/link";
import type { ReactNode } from "react";
import { API_URL } from "@/lib/api";
import { labelTone, type Tone } from "@/lib/format";
import { IconAlert } from "./icons";

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function Card({
  title,
  aside,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx("rounded-xl border border-slate-200 bg-white shadow-xs", className)}>
      {(title || aside) && (
        <header className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          <h2 className="text-[13px] font-semibold text-slate-900">{title}</h2>
          {aside && <div className="text-xs text-slate-500">{aside}</div>}
        </header>
      )}
      <div className={cx("px-5 pb-5", !title && !aside && "pt-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function PageHeader({
  title,
  subtitle,
  badge,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

const badgeTones: Record<Tone, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  orange: "bg-amber-50 text-amber-700 ring-amber-200",
  gray: "bg-slate-100 text-slate-600 ring-slate-200",
  indigo: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  blue: "bg-sky-50 text-sky-700 ring-sky-200",
};

export function Badge({ tone = "gray", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset",
        badgeTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function ScoreBadge({ label }: { label: string | null }) {
  if (!label) return null;
  return <Badge tone={labelTone(label)}>{label}</Badge>;
}

export function Chip({ children, mono }: { children: ReactNode; mono?: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 whitespace-nowrap",
        mono && "font-mono",
      )}
    >
      {children}
    </span>
  );
}

export function LiveDot({ tone = "blue" }: { tone?: "blue" | "green" | "red" }) {
  const color = { blue: "bg-sky-500", green: "bg-emerald-500", red: "bg-red-500" }[tone];
  return (
    <span className="relative inline-flex size-2">
      {tone !== "red" && <span className={cx("absolute inset-0 animate-ping rounded-full opacity-60", color)} />}
      <span className={cx("relative inline-flex size-2 rounded-full", color)} />
    </span>
  );
}

const buttonStyles = {
  primary: "bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm disabled:bg-indigo-300",
  secondary: "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:text-slate-400",
  ghost: "text-slate-600 hover:bg-slate-100",
};

export function buttonClass(variant: keyof typeof buttonStyles = "secondary", className?: string) {
  return cx(
    "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed",
    buttonStyles[variant],
    className,
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-slate-100", className)} />;
}

/** API'ye ulaşılamadığında gösterilen, nasıl başlatılacağını anlatan uyarı. */
export function ApiErrorNotice({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  const unreachable = "status" in error && (error as { status: number }).status === 0;
  return (
    <div className="mb-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <IconAlert className="mt-0.5 shrink-0" />
      <div className="flex-1">
        <p className="font-medium">{error.message}</p>
        {unreachable && (
          <p className="mt-1 text-xs text-red-700">
            Arka ucu proje kökünden başlatın:{" "}
            <code className="rounded bg-red-100 px-1 font-mono">uvicorn api.main:app --reload --port 8000</code>{" "}
            · adres: <code className="font-mono">{API_URL}</code>
          </p>
        )}
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className={buttonClass("secondary")}>
          Tekrar dene
        </button>
      )}
    </div>
  );
}

export function Placeholder({
  title,
  description,
  endpoints,
  children,
}: {
  title: string;
  description: string;
  endpoints: string[];
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} subtitle={description} />
      <Card>
        <div className="flex flex-col items-center gap-3 py-14 text-center">
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-medium text-indigo-700">
            Bir sonraki adımda eklenecek
          </span>
          <p className="max-w-md text-sm text-slate-500">
            Bu ekranın verisi arka uçta hazır; arayüzü bir sonraki adımda dolduracağız.
          </p>
          <div className="flex flex-wrap justify-center gap-1.5">
            {endpoints.map((e) => (
              <Chip key={e} mono>
                {e}
              </Chip>
            ))}
          </div>
          {children}
          <Link href="/" className={buttonClass("secondary", "mt-2")}>
            Kontrol Paneline dön
          </Link>
        </div>
      </Card>
    </>
  );
}
