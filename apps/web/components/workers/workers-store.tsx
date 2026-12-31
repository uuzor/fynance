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
import {
  ApiError,
  inviteWorker,
  listWorkers,
  resendWorkerInvite,
  type ApiInviteWorkerResult,
  type ApiWorkerInvite,
  type WorkerChannel,
} from "@/lib/api";
import { toWorker } from "@/lib/adapters/workers";
import type { Worker } from "@/lib/data";

interface WorkersValue {
  workers: Worker[];
  loading: boolean;
  error: string | null;
  inviting: boolean;
  resendingId: string | null;
  refresh: () => Promise<void>;
  invite: (input: {
    name: string;
    phone: string;
    channel: WorkerChannel;
  }) => Promise<ApiInviteWorkerResult>;
  resend: (
    workerId: string,
    channel?: WorkerChannel,
  ) => Promise<ApiWorkerInvite>;
}

const WorkersContext = createContext<WorkersValue | null>(null);

function errorMessage(cause: unknown): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : "Could not reach the worker service";
}

export function WorkersProvider({ children }: { children: React.ReactNode }) {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const rows = await listWorkers();
      if (!mounted.current) return;
      setWorkers(rows.map(toWorker));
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
    }, 20_000);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const invite = useCallback<WorkersValue["invite"]>(
    async (input) => {
      setInviting(true);
      try {
        const result = await inviteWorker(input);
        await refresh();
        return result;
      } finally {
        if (mounted.current) setInviting(false);
      }
    },
    [refresh],
  );

  const resend = useCallback<WorkersValue["resend"]>(
    async (workerId, channel) => {
      setResendingId(workerId);
      try {
        const result = await resendWorkerInvite(workerId, channel);
        await refresh();
        return result;
      } finally {
        if (mounted.current) setResendingId(null);
      }
    },
    [refresh],
  );

  const value = useMemo(
    () => ({
      workers,
      loading,
      error,
      inviting,
      resendingId,
      refresh,
      invite,
      resend,
    }),
    [error, invite, inviting, loading, refresh, resend, resendingId, workers],
  );

  return (
    <WorkersContext.Provider value={value}>{children}</WorkersContext.Provider>
  );
}

export function useWorkers() {
  const ctx = useContext(WorkersContext);
  if (!ctx) throw new Error("useWorkers must be used inside WorkersProvider");
  return ctx;
}
