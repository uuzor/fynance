"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRight, Mic, Phone, RefreshCw, UserPlus } from "lucide-react";
import { ApiError, type ApiWorkerInvite } from "@/lib/api";
import { WORKER_STATUS_TONE, type Worker } from "@/lib/data";
import { cn } from "@/lib/utils";
import { Avatar, Eyebrow, SourceChip } from "../atoms";
import { PageHeader, SectionTitle } from "../page-header";
import { useQueue } from "../queue-store";
import { useAuth } from "../auth/auth-provider";
import { FormError, Spinner, TextField } from "../auth/field";
import { useWorkers } from "./workers-store";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

const TONE_CLASS: Record<"ok" | "blue" | "muted" | "bad", string> = {
  ok: "text-mint",
  blue: "text-arc",
  muted: "text-ash",
  bad: "text-coral",
};

const TONE_RING: Record<"ok" | "blue" | "muted" | "bad", string> = {
  ok: "var(--mint-ring)",
  blue: "var(--arc-ring)",
  muted: "var(--line-strong)",
  bad: "var(--coral-ring)",
};

function errorText(cause: unknown): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : "Something went wrong. Try again.";
}

function firstName(name: string): string {
  return name.split(/\s+/)[0] || name;
}

function channelLabel(channel: "sms" | "whatsapp"): string {
  return channel === "whatsapp" ? "WhatsApp" : "SMS";
}

function inviteToast(
  invite: ApiWorkerInvite,
  name: string,
  noun: "Invite" | "Reminder",
): string {
  const first = firstName(name);
  const channel = channelLabel(invite.channel);
  if (invite.delivery === "failed") {
    return `${noun} for ${first} was logged, but ${channel} delivery failed.`;
  }
  if (invite.fallbackReason === "whatsapp_window_closed") {
    return `${noun} to ${first} sent by SMS · WhatsApp's 24-hour window is closed.`;
  }
  if (invite.fallbackReason === "whatsapp_disabled") {
    return `${noun} to ${first} sent by SMS · WhatsApp is disabled.`;
  }
  if (invite.fallbackReason === "sms_disabled") {
    return `${noun} to ${first} sent by WhatsApp · SMS is disabled.`;
  }
  if (invite.delivery === "logged") {
    return `${noun} to ${first} logged via ${channel} · provider not configured.`;
  }
  return `${noun} sent to ${first} via ${channel}.`;
}

function WorkerStatusChip({ worker }: { worker: Worker }) {
  const tone = WORKER_STATUS_TONE[worker.status];
  return (
    <span
      className={cn(
        "inline-flex h-[20px] items-center gap-1 rounded-[5px] px-1.5 text-2xs font-medium whitespace-nowrap",
        TONE_CLASS[tone],
      )}
      style={{ boxShadow: `0 0 0 0.5px ${TONE_RING[tone]}` }}
    >
      {worker.status === "connected" ? (
        <span className="size-[7px] rounded-full bg-mint" aria-hidden />
      ) : null}
      {worker.statusLabel}
    </span>
  );
}

function minutesLabel(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

function ProfileRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-3">
      <dt className="shrink-0 text-2xs text-steel">{label}</dt>
      <dd className="min-w-0 text-right text-sm text-chalk">{children}</dd>
    </div>
  );
}

function jobReference(worker: Worker): string {
  return (
    worker.onJobReference ??
    (worker.onJobId ? worker.onJobId.slice(0, 8) : "Job")
  );
}

function WorkerProfileCard({
  worker,
  canManage,
}: {
  worker: Worker;
  canManage: boolean;
}) {
  const { pushToast } = useQueue();
  const { resend, resendingId } = useWorkers();
  const canRemind =
    canManage &&
    (worker.status === "invited" || worker.status === "opened") &&
    worker.phone !== "No phone on file";
  const reminderBusy = resendingId === worker.id;

  async function remind() {
    try {
      const result = await resend(worker.id, worker.channel);
      pushToast(inviteToast(result, worker.name, "Reminder"));
    } catch (cause) {
      pushToast(errorText(cause));
    }
  }

  return (
    <section
      aria-label={`${worker.name} profile`}
      className="surface overflow-hidden rounded-[16px]"
    >
      <div className="flex items-start gap-3 px-4 pt-4 pb-3.5">
        <Avatar initials={worker.initials} className="size-[44px] text-xs" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-[450] tracking-[-0.02em] text-snow">
            {worker.name}
          </h2>
          <p className="num truncate text-2xs text-steel">
            {worker.role} · {worker.phone}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <SourceChip
              kind={worker.channel === "whatsapp" ? "whatsapp" : "sms"}
            />
            <WorkerStatusChip worker={worker} />
          </div>
        </div>
      </div>

      {worker.openQuestion ? (
        <div className="hair-t bg-soft-2 px-4 py-3">
          <Eyebrow className="text-arc">Open question</Eyebrow>
          <p className="mt-1 text-sm leading-snug text-chalk">
            {worker.openQuestion.text}
          </p>
          <p className="num mt-1 text-2xs text-steel">
            asked {worker.openQuestion.askedAt}
          </p>
        </div>
      ) : null}

      <dl className="hair-t flex flex-col divide-y divide-line py-1">
        <ProfileRow label="On today">
          {worker.onJobId ? (
            <span className="block">
              <Link
                href={`/app/jobs/${worker.onJobId}`}
                className="focus-ring rounded-[4px] text-arc hover:underline"
              >
                {jobReference(worker)} {worker.onJobLabel ?? ""}
              </Link>
              <span className="num mt-0.5 block text-2xs text-fog">
                {worker.onSiteSince ? `since ${worker.onSiteSince}` : "on site"}
                {worker.onSiteMinutes
                  ? ` · ${minutesLabel(worker.onSiteMinutes)} on site`
                  : ""}
              </span>
            </span>
          ) : (
            <span className="text-fog">Not on a job today</span>
          )}
        </ProfileRow>
        <ProfileRow label="Captures today">
          <span className="num">{worker.todayCaptures}</span>
        </ProfileRow>
        <ProfileRow label="Last capture">
          <span className="text-fog">
            {worker.lastCapture ?? "Nothing captured yet"}
          </span>
        </ProfileRow>
        <ProfileRow label="First capture">
          <span className="num text-fog">
            {worker.firstCaptureLabel
              ? worker.firstCaptureLabel.replace("First capture ", "")
              : "—"}
          </span>
        </ProfileRow>
        {worker.reminderNote ? (
          <ProfileRow label="Invite">
            <span className="text-fog">{worker.reminderNote}</span>
          </ProfileRow>
        ) : null}
      </dl>

      <div className="hair-t flex flex-wrap items-center gap-2 px-4 py-3.5">
        {worker.status === "opted_out" ? (
          <p className="text-2xs leading-relaxed text-fog">
            STOP reply honoured — invite via WhatsApp instead.
          </p>
        ) : worker.threadId ? (
          <Link
            href={`/app/chats/${worker.threadId}`}
            className="btn-bone h-[40px] px-4 text-sm"
          >
            <Mic className="size-3.5" aria-hidden />
            Open thread
          </Link>
        ) : (
          <p className="text-2xs leading-relaxed text-fog">
            {worker.status === "invited"
              ? "Thread opens after they reply."
              : "No thread yet."}
          </p>
        )}
        {canRemind ? (
          <button
            type="button"
            className="btn-ghost h-[40px] px-4 text-sm"
            onClick={() => void remind()}
            disabled={reminderBusy}
            aria-busy={reminderBusy}
          >
            {reminderBusy ? <Spinner className="size-3.5" /> : null}
            Send reminder
          </button>
        ) : null}
      </div>
    </section>
  );
}

function RosterSkeleton() {
  return (
    <div
      aria-label="Loading crew"
      role="status"
      className="surface overflow-hidden rounded-[16px]"
    >
      {Array.from({ length: 4 }).map((_, index) => (
        <div
          key={index}
          className="hair-b flex items-center gap-3 px-4 py-4 last:border-b-0"
        >
          <span className="size-8 animate-pulse rounded-full bg-soft-3" />
          <span className="flex-1 space-y-2">
            <span className="block h-3 w-1/3 animate-pulse rounded bg-soft-3" />
            <span className="block h-2.5 w-1/2 animate-pulse rounded bg-soft-3" />
          </span>
        </div>
      ))}
    </div>
  );
}

function EmptyRoster({
  canManage,
  onInvite,
}: {
  canManage: boolean;
  onInvite: () => void;
}) {
  return (
    <div className="surface rounded-[16px] px-5 py-10 text-center">
      <span className="hair mx-auto inline-flex size-11 items-center justify-center rounded-full text-chalk">
        <UserPlus className="size-5" aria-hidden />
      </span>
      <h2 className="mt-3 text-base font-[450] text-snow">No crew yet</h2>
      <p className="mx-auto mt-1 max-w-[360px] text-sm leading-relaxed text-fog">
        Invite your first worker. They opt in by text, then receipts, questions
        and on-site time land here.
      </p>
      {canManage ? (
        <button type="button" className="btn-bone mt-4" onClick={onInvite}>
          <UserPlus className="size-4" aria-hidden />
          Invite a worker
        </button>
      ) : null}
    </div>
  );
}

export function WorkersView() {
  const { workers, loading, error, refresh } = useWorkers();
  const { user } = useAuth();
  const canManage =
    !user?.role || user.role === "owner" || user.role === "office";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [mobileProfileId, setMobileProfileId] = useState<string | null>(null);
  const selected =
    workers.find((worker) => worker.id === selectedId) ?? workers[0];
  const mobileProfile = mobileProfileId
    ? workers.find((worker) => worker.id === mobileProfileId)
    : undefined;
  const connected = workers.filter(
    (worker) => worker.status === "connected",
  ).length;

  useEffect(() => {
    if (selectedId && !workers.some((worker) => worker.id === selectedId)) {
      setSelectedId(workers[0]?.id ?? null);
    }
  }, [selectedId, workers]);

  return (
    <div className="mx-auto w-full max-w-[1600px] pb-10">
      <PageHeader
        eyebrow="Crew"
        info="Invite a crew member once. Their replies, captures and on-site time show up here. Unknown numbers are quarantined, never matched by name similarity."
        right={
          <>
            <button
              type="button"
              onClick={() => void refresh()}
              className="btn-ghost size-[40px] px-0"
              aria-label="Refresh workers"
              disabled={loading}
            >
              <RefreshCw
                className={cn("size-4", loading && "animate-spin")}
                aria-hidden
              />
            </button>
            {canManage ? (
              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="btn-bone"
              >
                <UserPlus className="size-4" aria-hidden />
                Invite
              </button>
            ) : null}
          </>
        }
      />

      <div className="px-3 sm:px-5">
        {error ? (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-soft-2 px-4 py-3 text-sm text-coral shadow-[inset_0_0_0_0.5px_var(--coral-ring)]"
          >
            <span>{error}</span>
            <button
              type="button"
              className="btn-ghost h-[32px] px-3 text-xs"
              onClick={() => void refresh()}
            >
              Try again
            </button>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="space-y-6">
            <section aria-label="Crew list">
              <SectionTitle
                right={
                  <span className="num whitespace-nowrap">
                    {connected}/{workers.length} connected
                  </span>
                }
              >
                Roster
              </SectionTitle>
              {loading && workers.length === 0 ? (
                <RosterSkeleton />
              ) : workers.length === 0 ? (
                <EmptyRoster
                  canManage={canManage}
                  onInvite={() => setInviteOpen(true)}
                />
              ) : (
                <ul className="surface overflow-hidden rounded-[16px]">
                  {workers.map((w) => {
                    const isSelected = w.id === selected?.id;
                    const job = w.onJobId ? jobReference(w) : null;
                    return (
                      <li key={w.id} className="hair-b last:border-b-0">
                        <button
                          type="button"
                          onClick={() => setSelectedId(w.id)}
                          aria-pressed={isSelected}
                          className={cn(
                            "focus-ring relative hidden w-full items-center gap-3 px-4 py-3.5 text-left transition-colors lg:flex",
                            isSelected ? "bg-soft" : "hover:bg-soft-2",
                          )}
                        >
                          {isSelected ? (
                            <span
                              aria-hidden
                              className="absolute top-1/2 left-0 h-6 w-[3px] -translate-y-1/2 rounded-r bg-signal"
                            />
                          ) : null}
                          <Avatar initials={w.initials} />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="truncate text-base font-[450] text-snow">
                                {w.name}
                              </span>
                              <SourceChip
                                kind={
                                  w.channel === "whatsapp" ? "whatsapp" : "sms"
                                }
                              />
                              <WorkerStatusChip worker={w} />
                            </span>
                            <span className="num mt-0.5 block truncate text-2xs text-steel">
                              {w.role} · {w.phone}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2 text-right">
                            {w.openQuestion ? (
                              <span className="text-2xs text-arc">
                                Open question
                              </span>
                            ) : job ? (
                              <span className="num text-2xs text-fog">
                                on {job}
                              </span>
                            ) : null}
                            <ChevronRight
                              className={cn(
                                "size-4",
                                isSelected ? "text-chalk" : "text-steel",
                              )}
                              aria-hidden
                            />
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setMobileProfileId(w.id)}
                          aria-label={`Open ${w.name} profile`}
                          className="focus-ring flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-soft-2 lg:hidden"
                        >
                          <Avatar initials={w.initials} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-base font-[450] text-snow">
                                {w.name}
                              </span>
                              <SourceChip
                                kind={
                                  w.channel === "whatsapp" ? "whatsapp" : "sms"
                                }
                              />
                            </span>
                            <span className="num block truncate text-2xs text-steel">
                              {w.role} · {w.phone}
                            </span>
                            <span className="mt-1 flex items-center gap-1.5">
                              <WorkerStatusChip worker={w} />
                              <span className="num truncate text-2xs text-fog">
                                {w.openQuestion ? (
                                  <span className="text-arc">
                                    Open question
                                  </span>
                                ) : job ? (
                                  `on ${job}`
                                ) : w.lastCapture ? (
                                  w.lastCapture
                                ) : (
                                  "Nothing captured yet"
                                )}
                              </span>
                            </span>
                          </span>
                          <ChevronRight
                            className="size-4 shrink-0 text-steel"
                            aria-hidden
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <aside
            aria-label="Selected worker"
            className="hidden lg:sticky lg:top-4 lg:block"
          >
            <SectionTitle>Profile</SectionTitle>
            {selected ? (
              <WorkerProfileCard worker={selected} canManage={canManage} />
            ) : (
              <div className="surface rounded-[16px] px-4 py-8 text-center text-sm text-fog">
                {loading
                  ? "Loading crew…"
                  : "Select a worker to see their profile."}
              </div>
            )}
          </aside>
        </div>
      </div>

      <Sheet
        open={Boolean(mobileProfile)}
        onOpenChange={(open) => (!open ? setMobileProfileId(null) : undefined)}
      >
        <SheetContent
          side="right"
          initialFocus={false}
          className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full sm:max-w-[420px]"
        >
          {mobileProfile ? (
            <>
              <SheetHeader className="hair-b px-4 py-3">
                <Eyebrow>Profile</Eyebrow>
                <SheetTitle className="text-lg font-medium tracking-[-0.02em] text-snow">
                  {mobileProfile.name}
                </SheetTitle>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <WorkerProfileCard
                  worker={mobileProfile}
                  canManage={canManage}
                />
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <InviteSheet open={inviteOpen} onOpenChange={setInviteOpen} />
    </div>
  );
}

function InviteSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { pushToast } = useQueue();
  const { invite, inviting } = useWorkers();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [channel, setChannel] = useState<"sms" | "whatsapp">("whatsapp");
  const [formError, setFormError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    try {
      const result = await invite({
        name: name.trim(),
        phone: phone.trim(),
        channel,
      });
      if (result.inviteError) {
        pushToast(`Worker saved, but invite failed: ${result.inviteError}`);
      } else if (result.invite) {
        pushToast(inviteToast(result.invite, result.worker.name, "Invite"));
      } else {
        pushToast(`${result.worker.name} saved. Invite was not sent.`);
      }
      setName("");
      setPhone("");
      setChannel("whatsapp");
      onOpenChange(false);
    } catch (cause) {
      setFormError(errorText(cause));
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full sm:max-w-[440px]"
      >
        <SheetHeader className="hair-b gap-1 px-4 py-3.5">
          <Eyebrow>Invite</Eyebrow>
          <SheetTitle className="text-lg font-medium tracking-[-0.02em] text-snow">
            Invite a worker
          </SheetTitle>
          <SheetDescription className="text-sm leading-relaxed text-fog">
            Add a crew member and send one opt-in message. WhatsApp is the
            default; SMS needs a YES reply to opt in.
          </SheetDescription>
        </SheetHeader>

        <form
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
          onSubmit={(event) => void submit(event)}
        >
          <div className="space-y-4">
            <TextField
              id="worker-name"
              label="Name"
              placeholder="Hank Morales"
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              autoFocus
            />
            <TextField
              id="worker-phone"
              label="Mobile number"
              placeholder="(512) 555-0126"
              hint="US or E.164. The invite is sent to this number."
              autoComplete="tel"
              inputMode="tel"
              icon={Phone}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              required
            />
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-chalk">Invite by</span>
              <div
                className="grid grid-cols-2 gap-2"
                role="group"
                aria-label="Invite channel"
              >
                <button
                  type="button"
                  aria-pressed={channel === "whatsapp"}
                  onClick={() => setChannel("whatsapp")}
                  className={cn(
                    "focus-ring h-[42px] rounded-[10px] text-sm transition-colors",
                    channel === "whatsapp"
                      ? "bg-soft-3 text-snow shadow-[inset_0_0_0_0.5px_var(--line-bold)]"
                      : "text-fog hover:bg-soft-2",
                  )}
                >
                  WhatsApp
                </button>
                <button
                  type="button"
                  aria-pressed={channel === "sms"}
                  onClick={() => setChannel("sms")}
                  className={cn(
                    "focus-ring h-[42px] rounded-[10px] text-sm transition-colors",
                    channel === "sms"
                      ? "bg-soft-3 text-snow shadow-[inset_0_0_0_0.5px_var(--line-bold)]"
                      : "text-fog hover:bg-soft-2",
                  )}
                >
                  SMS
                </button>
              </div>
              <p className="text-2xs leading-relaxed text-steel">
                If the chosen channel is unavailable, JobOS falls back to the
                other enabled channel and tells you.
              </p>
            </div>
            <FormError>{formError}</FormError>
            <button
              type="submit"
              className="btn-bone w-full"
              disabled={inviting}
              aria-busy={inviting}
            >
              {inviting ? (
                <Spinner className="size-4" />
              ) : (
                <UserPlus className="size-4" aria-hidden />
              )}
              Send invite
            </button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
