"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Health } from "@/lib/api";
import { useApi } from "@/lib/useApi";

interface HealthContext {
  health: Health | undefined;
  error: Error | undefined;
  loading: boolean;
}

const Context = createContext<HealthContext>({ health: undefined, error: undefined, loading: true });

/** `/api/health` tüm uygulama için tek bir yerden, 15 sn'de bir sorgulanır. */
export function HealthProvider({ children }: { children: ReactNode }) {
  const { data, error, loading } = useApi<Health>("/api/health", { refreshMs: 15_000 });
  return <Context.Provider value={{ health: data, error, loading }}>{children}</Context.Provider>;
}

export const useHealth = () => useContext(Context);
