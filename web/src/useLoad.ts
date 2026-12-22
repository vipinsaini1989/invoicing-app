import { type DependencyList, useCallback, useEffect, useState } from "react";
import { RequestError } from "./api.ts";

/**
 * Loads data and, while `pollMs` returns a number, keeps refreshing it.
 * A failed refresh keeps showing the last good data.
 */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList, pollMs?: (data: T) => number | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest: T | null = null;
    setData(null);
    const run = async () => {
      try {
        latest = await load();
        if (!active) return;
        setData(latest);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(err as RequestError);
      }
      const next = latest !== null ? pollMs?.(latest) : null;
      if (next) timer = setTimeout(run, next);
    };
    void run();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [...deps, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, setData, error: data ? null : error, retry };
}
