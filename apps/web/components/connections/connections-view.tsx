"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Loader2,
  Minus,
  Plug,
  RefreshCw,
  TriangleAlert,
  Unplug,
  X,
} from "lucide-react";
import {
  ApiError,
  authorizeJobber,
  authorizeQuickBooks,
  getConnectionsHealth,
  revokeConnection,
  type ApiConnectionHealth,
} from "@/lib/api";
import { useAuth } from "@/components/auth/auth-provider";
import { minutesAgo, timeLabel } from "@/lib/adapters/common";
import { timeAgo } from "@/lib/data";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { Eyebrow } from "@/components/atoms";

type OAuthProvider = "jobber" | "quickbooks";
type Notice = { tone: "ok" | "error" | "info"; text: string };

function errorText(cause: unknown): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : "Something went wrong. Try again.";
}

function setupHint(provider: string): string {
  return provider === "jobber"
    ? "Set JOBBER_CLIENT_ID and JOBBER_CLIENT_SECRET on the API."
    : "Set QBO_CLIENT_ID and QBO_CLIENT_SECRET on the API.";
}

function callbackNotice(status: string): Notice {
  if (status === "connected") {
    return { tone: "ok", text: "Provider connected. Health checks refreshed." };
  }
  if (status === "denied") {
    return { tone: "info", text: "Connection was cancelled. Nothing changed." };
  }
  return {
    tone: "error",
    text: "Connection failed. Check the callback URL and credentials, then try again.",
  };
}

function lastSyncLabel(value: string | null): string {
  if (!value) return "not connected";
  return `last sync ${timeAgo(minutesAgo(value))}`;
}

export function ConnectionsView() {
  const { user } = useAuth();
  const canManage = user?.role === "owner" || user?.role === "office";
  const [connections, setConnections] = useState<ApiConnectionHealth[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);

  const load = useCallback(async (mode: "initial" | "refresh" = "refresh") => {
    if (mode === "initial") setLoading(true);
    else setRefreshing(true);
    try {
      setConnections(await getConnectionsHealth());
      setError(null);
      setCheckedAt(Date.now());
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load("initial");
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("status");
    if (!status) return;
    setNotice(callbackNotice(status));
    params.delete("status");
    const query = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
    if (status === "connected") void load("refresh");
  }, [load]);

  const healthy = useMemo(
    () =>
      connections.filter(
        (connection) =>
          connection.status === "Connected" ||
          connection.status === "Configured",
      ).length,
    [connections],
  );

  async function connect(connection: ApiConnectionHealth) {
    if (!canManage || busyId) return;
    setBusyId(connection.id);
    setError(null);
    setNotice(null);
    try {
      const authorize =
        connection.id === "jobber" ? authorizeJobber : authorizeQuickBooks;
      const result = await authorize("/app/connections");
      window.location.assign(result.url);
    } catch (cause) {
      setNotice({ tone: "error", text: errorText(cause) });
      setBusyId(null);
    }
  }

  async function disconnect(connection: ApiConnectionHealth) {
    if (!canManage || !connection.connectionId || busyId) return;
    const confirmed = window.confirm(
      `Disconnect ${connection.name}? Synced data stays, but new syncs stop until you reconnect.`,
    );
    if (!confirmed) return;
    setBusyId(connection.id);
    setError(null);
    setNotice(null);
    try {
      await revokeConnection(connection.connectionId);
      setNotice({ tone: "info", text: `${connection.name} disconnected.` });
      await load("refresh");
    } catch (cause) {
      setNotice({ tone: "error", text: errorText(cause) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-[1240px] pb-16">
      <PageHeader
        eyebrow="Plumbing"
        info="Jobber owns jobs, crew and scheduling. QuickBooks provides purchases and receives approved costs as one explicit batch. US SMS needs 10DLC registration and WhatsApp needs approved templates outside the 24-hour window — if registration is incomplete, nudges fail loudly."
        right={
          <div className="flex items-center gap-2">
            <div className="hair inline-flex h-[38px] items-center gap-2 rounded-[10px] px-3 text-2xs text-fog">
              <span
                className={cn(
                  "size-[8px] rounded-full",
                  error
                    ? "bg-coral"
                    : healthy > 0
                      ? "pulse-dot bg-mint"
                      : "bg-steel",
                )}
                aria-hidden
              />
              {loading
                ? "Checking provider health…"
                : error
                  ? "Health check failed"
                  : `${healthy}/${connections.length} providers healthy${
                      checkedAt
                        ? ` · probes ran ${timeLabel(new Date(checkedAt).toISOString())}`
                        : ""
                    }`}
            </div>
            <button
              type="button"
              onClick={() => void load("refresh")}
              className="btn-ghost size-[38px] px-0"
              aria-label="Refresh connections"
              disabled={loading || refreshing}
            >
              <RefreshCw
                className={cn(
                  "size-4",
                  (loading || refreshing) && "animate-spin",
                )}
                aria-hidden
              />
            </button>
          </div>
        }
      />

      <div className="px-3 sm:px-5">
        {error ? (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-coral/40 bg-coral/[0.07] px-3 py-2.5 text-sm text-chalk"
          >
            <span className="flex items-center gap-2">
              <TriangleAlert
                className="size-4 shrink-0 text-coral"
                aria-hidden
              />
              {error}
            </span>
            <button
              type="button"
              className="btn-ghost h-[32px] px-3 text-xs"
              onClick={() => void load("refresh")}
            >
              Try again
            </button>
          </div>
        ) : null}
        {notice ? (
          <div
            role="status"
            className={cn(
              "mb-3 flex items-start gap-2 rounded-[10px] border px-3 py-2.5 text-sm",
              notice.tone === "ok"
                ? "border-mint/40 bg-mint/[0.07] text-chalk"
                : notice.tone === "error"
                  ? "border-coral/40 bg-coral/[0.07] text-chalk"
                  : "border-line-strong bg-soft-2 text-chalk",
            )}
          >
            <span className="min-w-0 flex-1 leading-snug">{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="focus-ring -mr-1 inline-flex size-[24px] shrink-0 items-center justify-center rounded-[7px] text-steel hover:text-snow"
              aria-label="Dismiss message"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {loading && connections.length === 0
            ? Array.from({ length: 4 }).map((_, index) => (
                <div
                  key={index}
                  className="surface animate-pulse rounded-[16px] p-6"
                  aria-hidden
                >
                  <div className="h-5 w-32 rounded bg-soft-3" />
                  <div className="mt-3 h-3 w-48 rounded bg-soft-2" />
                  <div className="mt-5 h-3 w-full rounded bg-soft-2" />
                  <div className="mt-2 h-3 w-4/5 rounded bg-soft-2" />
                  <div className="mt-5 space-y-2">
                    <div className="h-3 w-2/3 rounded bg-soft-2" />
                    <div className="h-3 w-3/4 rounded bg-soft-2" />
                    <div className="h-3 w-1/2 rounded bg-soft-2" />
                  </div>
                </div>
              ))
            : connections.map((connection) => {
                const ok =
                  connection.status === "Connected" ||
                  connection.status === "Configured";
                const needsReauth = connection.status === "Needs reauth";
                const provider: OAuthProvider | null =
                  connection.id === "jobber"
                    ? "jobber"
                    : connection.id === "qbo"
                      ? "quickbooks"
                      : null;
                const busy = busyId === connection.id;
                return (
                  <section
                    key={connection.id}
                    className="surface rounded-[16px] p-6"
                    aria-label={connection.name}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-xl font-[450] tracking-[-0.022em] text-snow">
                          {connection.name}
                        </h2>
                        <p className="num mt-0.5 text-2xs text-steel">
                          {lastSyncLabel(connection.lastSyncAt)}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "inline-flex h-[24px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-2xs",
                          ok
                            ? "text-mint"
                            : needsReauth
                              ? "text-coral"
                              : "text-fog",
                        )}
                        style={{
                          boxShadow: `0 0 0 0.5px ${
                            ok
                              ? "var(--mint-ring)"
                              : needsReauth
                                ? "var(--coral-ring)"
                                : "var(--line-strong)"
                          }`,
                        }}
                      >
                        <span
                          className={cn(
                            "size-[7px] rounded-full",
                            ok
                              ? "bg-mint"
                              : needsReauth
                                ? "bg-coral"
                                : "bg-steel",
                          )}
                          aria-hidden
                        />
                        {connection.status}
                      </span>
                    </div>

                    <p className="mt-2.5 text-sm leading-relaxed text-fog">
                      {connection.role}
                    </p>

                    <blockquote className="mt-3 border-l-2 border-line-strong pl-3 text-sm leading-relaxed text-chalk">
                      {connection.permission}
                    </blockquote>

                    <div className="hair-t mt-4 pt-3.5">
                      <Eyebrow>Capability probes</Eyebrow>
                      <ul className="mt-2.5 space-y-2.5">
                        {connection.probes.map((probe) => (
                          <li
                            key={probe.label}
                            className="flex items-start gap-2.5 text-sm"
                          >
                            <span
                              className={cn(
                                "mt-[1px] inline-flex size-[20px] shrink-0 items-center justify-center rounded-full",
                                probe.ok ? "text-mint" : "text-steel",
                              )}
                              style={{
                                boxShadow: probe.ok
                                  ? "0 0 0 0.5px var(--mint-ring)"
                                  : "0 0 0 0.5px var(--line-strong)",
                              }}
                              aria-hidden
                            >
                              {probe.ok ? (
                                <Check className="size-2.5" />
                              ) : (
                                <Minus className="size-2.5" />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="text-chalk">{probe.label}</span>
                              <span className="block text-2xs leading-snug text-fog">
                                {probe.result}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {provider ? (
                      <div className="hair-t mt-4 flex flex-wrap items-center justify-between gap-2 pt-3.5">
                        <p className="max-w-[360px] text-2xs leading-snug text-steel">
                          {connection.configured
                            ? ok || needsReauth
                              ? "Reconnect to refresh scopes or repair a broken token."
                              : "Connect to start syncing."
                            : setupHint(provider)}
                        </p>
                        {canManage ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={
                                !connection.configured || busyId !== null
                              }
                              onClick={() => void connect(connection)}
                              className="btn-bone h-[32px] gap-2 px-3.5 text-xs font-medium disabled:opacity-50"
                            >
                              {busy ? (
                                <Loader2
                                  className="size-3.5 animate-spin"
                                  aria-hidden
                                />
                              ) : (
                                <Plug className="size-3.5" aria-hidden />
                              )}
                              {busy
                                ? "Opening…"
                                : ok || needsReauth
                                  ? "Reconnect"
                                  : "Connect"}{" "}
                              {provider === "jobber" ? "Jobber" : "QuickBooks"}
                            </button>
                            {connection.connectionId ? (
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => void disconnect(connection)}
                                className="btn-quiet h-[32px] gap-1.5 px-2.5 text-xs text-steel hover:text-coral disabled:opacity-50"
                              >
                                <Unplug className="size-3.5" aria-hidden />
                                Disconnect
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-2xs text-steel">
                            Owner or office can connect
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="hair-t mt-4 pt-3.5">
                        <p className="text-2xs leading-snug text-steel">
                          {connection.configured
                            ? "Configured with server environment variables."
                            : connection.id === "sms"
                              ? "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER on the API."
                              : "Set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_APP_SECRET on the API."}
                        </p>
                      </div>
                    )}
                  </section>
                );
              })}
        </div>
      </div>
    </div>
  );
}
