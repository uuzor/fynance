"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, CornerDownLeft, Mic } from "lucide-react";
import type { Thread } from "@/lib/data";
import { cn } from "@/lib/utils";
import { ConfidenceDots, Eyebrow } from "@/components/atoms";
import { useQueue } from "../queue-store";
import { ThreadAvatar, ThreadChip } from "./chat-atoms";
import { useThreads } from "./thread-store";

const QUICK_REPLIES = ["Got it", "Need receipt", "Which job?"];

function dotsFromCount(dots: 1 | 2 | 3) {
  return dots === 3 ? "strong" : dots === 2 ? "medium" : "weak";
}

export function ChatThread({ thread }: { thread: Thread }) {
  const { send, sendingId } = useThreads();
  const { pushToast } = useQueue();
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft("");
  }, [thread.id]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.id, thread.messages.length]);

  const sending = sendingId === thread.id;
  const costJobId = thread.messages.find(
    (message) => message.parse?.job.jobId,
  )?.parse?.job.jobId;

  const submit = async (text: string, template?: string) => {
    if (sending) return;
    if (await send(thread.id, text, template)) setDraft("");
  };

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label={`Conversation with ${thread.name}`}
    >
      <div className="hair-b flex h-[48px] shrink-0 items-center gap-1.5 px-2 sm:px-4 lg:px-5">
        <Link
          href="/app/chats"
          aria-label="Back to all chats"
          className="focus-ring inline-flex size-[42px] shrink-0 items-center justify-center rounded-[12px] text-chalk transition-colors hover:bg-soft lg:hidden"
        >
          <ChevronLeft className="size-[22px]" strokeWidth={1.8} aria-hidden />
        </Link>
        <ThreadAvatar thread={thread} className="hidden size-[34px] sm:flex" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-[450] text-snow">
            {thread.name}
          </div>
          <div className="truncate text-2xs text-steel">{thread.sub}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {costJobId ? (
            <Link
              href={`/app/jobs/${costJobId}#costs`}
              className="focus-ring num hidden rounded-[6px] text-2xs text-arc hover:underline sm:inline"
            >
              open the cost record ▸
            </Link>
          ) : null}
          <ThreadChip status={thread.status} />
        </div>
      </div>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5 sm:py-5"
      >
        <div className="mx-auto w-full max-w-[920px] space-y-5">
          {thread.messages.map((m) => {
            if (m.from === "system" && m.parse) {
              return (
                <div key={m.id} className="max-w-[620px]">
                  <div className="hair rounded-[12px] bg-soft-2 p-3.5">
                    <div className="flex items-center justify-between">
                      <Eyebrow>Parse card</Eyebrow>
                      <span className="num text-2xs text-steel">
                        {m.timeLabel}
                      </span>
                    </div>
                    <dl className="mt-2 space-y-1.5 text-sm leading-snug">
                      <div className="flex gap-2.5">
                        <dt className="w-[56px] shrink-0 text-steel">Read</dt>
                        <dd className="min-w-0 flex-1 text-chalk">
                          {m.parse.read}
                        </dd>
                      </div>
                      <div className="flex gap-2.5">
                        <dt className="w-[56px] shrink-0 text-steel">Job</dt>
                        <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-chalk">
                          {m.parse.job.label}
                          <ConfidenceDots
                            level={dotsFromCount(m.parse.job.dots)}
                          />
                        </dd>
                      </div>
                      <div className="flex gap-2.5">
                        <dt className="w-[56px] shrink-0 text-steel">→</dt>
                        <dd
                          className={cn(
                            "min-w-0 flex-1",
                            m.parse.tone === "ok" && "text-mint",
                            m.parse.tone === "wait" && "text-arc",
                            m.parse.tone === "info" && "text-fog",
                          )}
                        >
                          {m.parse.outcome}
                        </dd>
                      </div>
                    </dl>
                    {m.parse.job.jobId ? (
                      <Link
                        href={`/app/jobs/${m.parse.job.jobId}#costs`}
                        className="focus-ring mt-2 inline-block rounded-[6px] text-2xs text-arc hover:underline"
                      >
                        cost record on {m.parse.job.label} ▸
                      </Link>
                    ) : null}
                  </div>
                </div>
              );
            }
            const mine = m.from === "office";
            const images = m.images?.length
              ? m.images
              : m.image
                ? [m.image]
                : [];
            return (
              <div
                key={m.id}
                className={cn(
                  "flex flex-col",
                  mine ? "items-end" : "items-start",
                )}
              >
                <div
                  className={cn(
                    "max-w-[86%] rounded-[16px] px-4 py-2.5 text-base leading-relaxed sm:max-w-[560px]",
                    mine
                      ? "rounded-br-[6px] bg-soft-3 text-snow"
                      : "rounded-bl-[6px] bg-charcoal text-snow",
                  )}
                >
                  {m.template ? (
                    <div className="eyebrow mb-1 text-steel">{m.template}</div>
                  ) : null}
                  {images.length > 0 ? (
                    <div
                      className={cn(
                        "mb-2 grid gap-1.5",
                        images.length > 1
                          ? "w-full max-w-[356px] grid-cols-2"
                          : "w-[172px]",
                      )}
                    >
                      {images.map((src, index) => (
                        <a
                          key={`${m.id}-image-${index}`}
                          href={src}
                          target="_blank"
                          rel="noreferrer"
                          className={cn(
                            "focus-ring relative block overflow-hidden rounded-[10px] bg-void",
                            images.length > 1 ? "h-[170px]" : "h-[220px]",
                          )}
                          aria-label={`Open receipt photo ${index + 1}`}
                        >
                          <Image
                            src={src}
                            alt={
                              images.length > 1
                                ? `${m.imageAlt ?? "Receipt photo"} ${index + 1}`
                                : (m.imageAlt ?? "Receipt photo from worker")
                            }
                            fill
                            unoptimized
                            sizes={
                              images.length > 1
                                ? "(max-width: 640px) 45vw, 174px"
                                : "172px"
                            }
                            className="object-cover object-top"
                          />
                        </a>
                      ))}
                    </div>
                  ) : null}
                  {m.audio ? (
                    <div className="mb-1.5 flex flex-col gap-1">
                      <div className="flex w-[260px] max-w-full items-center gap-2 rounded-[12px] bg-soft px-2.5 py-2">
                        <Mic
                          className="size-4 shrink-0 text-steel"
                          aria-hidden
                        />
                        <audio
                          controls
                          preload="metadata"
                          src={m.audio.src}
                          className="h-8 min-w-0 flex-1"
                          aria-label="Voice note from worker"
                        />
                      </div>
                      <a
                        href={m.audio.src}
                        download
                        className="focus-ring self-start rounded-[6px] text-2xs text-arc hover:underline"
                      >
                        Download voice note
                      </a>
                    </div>
                  ) : m.voice ? (
                    <div className="mb-1.5 flex items-center gap-2 text-chalk">
                      <span className="inline-flex h-[36px] items-center gap-2 rounded-full bg-soft px-3.5 text-xs">
                        <Mic className="size-3.5" aria-hidden />
                        {m.voice.duration}
                      </span>
                      <span className="text-2xs text-steel">voice note</span>
                    </div>
                  ) : null}
                  {m.text ? <p>{m.text}</p> : null}
                </div>
                <span className="num mt-1 px-1 text-2xs text-steel">
                  {m.timeLabel}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="hair-t shrink-0 px-3 py-2.5 sm:px-5 sm:py-3">
        <div className="mx-auto w-full max-w-[920px]">
          {thread.status === "quarantine" ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <p className="flex-1 text-sm leading-snug text-fog">
                Unknown number — nothing was matched.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() =>
                    pushToast(
                      `Approval is not connected yet — add ${thread.name} in Workers.`,
                    )
                  }
                >
                  This is a crew member
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() =>
                    pushToast(
                      "Blocked. The message stays quarantined for 30 days.",
                    )
                  }
                >
                  Block sender
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_REPLIES.map((reply) => (
                  <button
                    key={reply}
                    type="button"
                    onClick={() => void submit(reply, "quick reply")}
                    className="focus-ring hair h-[38px] rounded-full px-3.5 text-xs text-chalk transition-colors hover:bg-soft hover:text-snow"
                  >
                    {reply}
                  </button>
                ))}
              </div>
              <form
                className="mt-2 flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit(draft);
                }}
              >
                <label className="sr-only" htmlFor="reply-input">
                  Reply to {thread.name}
                </label>
                <input
                  id="reply-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Reply to ${thread.name.split(" ")[0]}…`}
                  className="focus-ring hair h-[42px] min-w-0 flex-1 rounded-[12px] bg-soft-2 px-3.5 text-base text-snow placeholder:text-steel"
                />
                <button
                  type="submit"
                  className="btn-bone h-[42px] px-4"
                  disabled={!draft.trim() || sending}
                >
                  {sending ? "Sending…" : "Send"}{" "}
                  <CornerDownLeft
                    className="hidden size-3.5 sm:block"
                    aria-hidden
                  />
                </button>
              </form>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-steel">
                <span>{thread.windowNote}</span>
                {thread.nextChannel ? (
                  <span
                    className="rounded-[5px] px-1.5 py-0.5"
                    style={{ boxShadow: "0 0 0 0.5px var(--line-strong)" }}
                  >
                    Next reply:{" "}
                    {thread.nextChannel === "whatsapp" ? "WhatsApp" : "SMS"}
                  </span>
                ) : null}
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
