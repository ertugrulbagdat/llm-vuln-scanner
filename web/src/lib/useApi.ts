"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

interface State<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
}

/**
 * GET isteğini bileşen ömrüne bağlar. `path` null ise istek atılmaz.
 * `refreshMs` verilirse veri arka planda periyodik yenilenir (önceki veri korunur).
 */
export function useApi<T>(path: string | null, options: { refreshMs?: number } = {}) {
  const [state, setState] = useState<State<T>>({
    data: undefined,
    error: undefined,
    loading: path !== null,
  });
  const [tick, setTick] = useState(0);

  // Yeni yanıt gelene kadar önceki veri korunur; filtre değişirken arayüz titremez.
  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true }));

    api<T>(path, { signal: controller.signal })
      .then((data) => setState({ data, error: undefined, loading: false }))
      .catch((error: Error) => {
        if (error.name === "AbortError") return;
        setState((s) => ({ ...s, error, loading: false }));
      });
    return () => controller.abort();
  }, [path, tick]);

  useEffect(() => {
    if (!options.refreshMs || path === null) return;
    const id = setInterval(() => setTick((t) => t + 1), options.refreshMs);
    return () => clearInterval(id);
  }, [options.refreshMs, path]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
