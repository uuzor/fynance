"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { Thread } from "@/lib/data";
import { cn } from "@/lib/utils";
import { Eyebrow, SourceChip } from "@/components/atoms";
import { ThreadAvatar, ThreadChip } from "./chat-atoms";

export function ChatList({
  threads,
  activeId,
  loading = false,
  error = null,
}: {
  threads: Thread[];
  activeId?: string;
  loading?: boolean;
  error?: string | null;
}) {
  const [needsOnly, setNeedsOnly] = useState(false);
  const needsCount = threads.filter(
    (t) => t.status === "needs_reply" || t.status === "quarantine",
  ).length;
  const visible = useMemo(
    () =>
      needsOnly
        ? threads.filter(
            (t) => t.status === "needs_reply" || t.status === "quarantine",
          )
        : threads,
    [threads, needsOnly],
  );

  return (
    <aside className="flex min-h-0 flex-col" aria-label="Conversations">
      <div className="hair-b flex h-[42px] shrink-0 items-center justify-between gap-3 px-3 sm:px-5">
        <Eyebrow>Conversations</Eyebrow>
        <div
          className="flex items-center gap-0.5 rounded-[10px] bg-soft-2 p-0.5"
          style={{ boxShadow: "inset 0 0 0 0.5px var(--line)" }}
          role="group"
          aria-label="Filter conversations"
        >
          <button
            type="button"
            onClick={() => setNeedsOnly(false)}
            aria-pressed={!needsOnly}
            className={cn(
              "focus-ring h-[28px] rounded-[7px] px-2 text-xs transition-colors",
              !needsOnly ? "bg-soft-3 text-snow" : "text-fog hover:text-chalk",
            )}
          >
            All {threads.length}
          </button>
          <button
            type="button"
            onClick={() => setNeedsOnly(true)}
            aria-pressed={needsOnly}
            className={cn(
              "focus-ring h-[28px] rounded-[7px] px-2 text-xs transition-colors",
              needsOnly ? "bg-soft-3 text-snow" : "text-fog hover:text-chalk",
            )}
          >
            Needs reply {needsCount}
          </button>
        </div>
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {visible.map((t) => {
          const isActive = t.id === activeId;
          const unread =
            t.status === "needs_reply" || t.status === "quarantine";
          return (
            <li key={t.id}>
              <Link
                href={`/app/chats/${t.id}`}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "hair-b flex items-start gap-2.5 px-3 py-2.5 transition-colors sm:px-5 sm:py-3",
                  isActive ? "bg-soft" : "hover:bg-soft-2",
                )}
              >
                <ThreadAvatar thread={t} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      {unread ? (
                        <span
                          className="size-[7px] shrink-0 rounded-full bg-snow"
                          aria-hidden
                        />
                      ) : null}
                      <span className="truncate text-base font-[450] text-snow">
                        {t.name}
                      </span>
                    </span>
                    <span className="num shrink-0 text-2xs text-steel">
                      {t.timeLabel}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-chalk">
                    {t.preview}
                  </span>
                  <span className="mt-1 flex items-center gap-1.5">
                    {t.channel === "whatsapp" ? (
                      <SourceChip kind="whatsapp" />
                    ) : null}
                    {t.channel === "sms" ? <SourceChip kind="sms" /> : null}
                    <ThreadChip status={t.status} />
                    {t.amountLabel ? (
                      <span className="num ml-auto shrink-0 text-sm text-chalk">
                        {t.amountLabel}
                      </span>
                    ) : null}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
        {visible.length === 0 ? (
          <li className="px-5 py-8 text-sm leading-relaxed text-fog">
            {error
              ? error
              : loading
                ? "Loading conversations…"
                : needsOnly
                  ? "Nothing needs a reply right now."
                  : "No worker conversations yet."}
          </li>
        ) : null}
      </ul>
    </aside>
  );
}
