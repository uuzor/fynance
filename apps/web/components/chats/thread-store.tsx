"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, listThreads, sendThreadMessage } from "@/lib/api";
import { toThread } from "@/lib/adapters/threads";
import type { Thread } from "@/lib/data";
import { useQueue } from "../queue-store";

interface ThreadsValue {
  threads: Thread[];
  loading: boolean;
  error: string | null;
  sendingId: string | null;
  refresh: () => Promise<void>;
  send: (threadId: string, text: string, template?: string) => Promise<boolean>;
}

const ThreadsContext = createContext<ThreadsValue | null>(null);

function errorMessage(cause: unknown): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : "Could not reach the chat service";
}

function channelLabel(channel: "sms" | "whatsapp"): string {
  return channel === "whatsapp" ? "WhatsApp" : "SMS";
}

export function ThreadsProvider({ children }: { children: React.ReactNode }) {
  const { pushToast } = useQueue();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const rows = await listThreads();
      if (!mounted.current) return;
      setThreads(
        [...rows]
          .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
          .map(toThread),
      );
      setError(null);
    } catch (cause) {
      if (!mounted.current) return;
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await refresh();
      if (mounted.current) setLoading(false);
    })();
  }, [refresh]);

  useEffect(() => {
    const onFocus = () => void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15_000);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const send = useCallback(
    async (
      threadId: string,
      raw: string,
      template?: string,
    ): Promise<boolean> => {
      const text = raw.trim();
      const target = threads.find((thread) => thread.id === threadId);
      if (!text || !target || sendingId) return false;

      setSendingId(threadId);
      try {
        const result = await sendThreadMessage(threadId, { text, template });
        await refresh();
        const first = target.name.split(" ")[0] || target.name;
        const via = channelLabel(result.channel);
        if (result.delivery === "failed") {
          pushToast(`Logged to ${first} via ${via}, but delivery failed.`);
        } else if (result.fallbackReason === "whatsapp_window_closed") {
          pushToast(
            `Sent to ${first} by SMS · WhatsApp's 24-hour window closed until they reply there.`,
          );
        } else if (result.delivery === "logged") {
          pushToast(`Logged to ${first} via ${via} · provider not configured.`);
        } else {
          pushToast(`Sent to ${first} via ${via}.`);
        }
        return true;
      } catch (cause) {
        pushToast(errorMessage(cause));
        return false;
      } finally {
        if (mounted.current) setSendingId(null);
      }
    },
    [pushToast, refresh, sendingId, threads],
  );

  const value = useMemo(
    () => ({ threads, loading, error, sendingId, refresh, send }),
    [error, loading, refresh, send, sendingId, threads],
  );
  return (
    <ThreadsContext.Provider value={value}>{children}</ThreadsContext.Provider>
  );
}

export function useThreads() {
  const ctx = useContext(ThreadsContext);
  if (!ctx) throw new Error("useThreads must be used inside ThreadsProvider");
  return ctx;
}
