import { useEffect, useReducer, useRef } from "react";

/**
 * Runs `task` now and then every `intervalMs` while the tab is visible.
 * Pauses when hidden (Page Visibility API), resumes immediately when the tab
 * becomes visible again or the browser comes back online.
 * Changing `key` restarts the cycle (e.g. when the watchlist changes).
 */
export function usePolling(task: () => Promise<void>, intervalMs: number, key: string, enabled = true) {
  const taskRef = useRef(task);
  taskRef.current = task;

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    let running = false;

    const schedule = () => {
      clearTimeout(timer);
      if (!cancelled && !document.hidden) timer = setTimeout(run, intervalMs);
    };
    const run = async () => {
      if (cancelled || document.hidden || running) return;
      running = true;
      try {
        await taskRef.current();
      } finally {
        running = false;
        schedule();
      }
    };
    const wake = () => {
      clearTimeout(timer);
      if (!document.hidden) void run();
    };

    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    void run();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [intervalMs, key, enabled]);
}

/** Re-renders every `ms` so relative times and the stale badge stay current. */
export function useNow(ms = 1000): number {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const id = setInterval(tick, ms);
    return () => clearInterval(id);
  }, [ms]);
  return Date.now();
}
