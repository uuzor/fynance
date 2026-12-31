import type { ApiWorker } from "@/lib/api";
import { initialsOf, minutesAgo, timeLabel } from "@/lib/adapters/common";
import { timeAgo, type Worker } from "@/lib/data";

const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "America/Chicago",
});

function formatPhone(phone: string | null): string {
  if (!phone) return "No phone on file";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return phone;
}

function dateLabel(value: string | null): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return shortDate.format(date);
}

export function toWorker(worker: ApiWorker): Worker {
  return {
    id: worker.id,
    name: worker.name,
    initials: worker.initials || initialsOf(worker.name),
    role: worker.role || "Crew",
    channel: worker.channel,
    phone: formatPhone(worker.phone),
    status: worker.status,
    statusLabel: worker.statusLabel,
    firstCaptureLabel: dateLabel(worker.firstCaptureAt)
      ? `First capture ${dateLabel(worker.firstCaptureAt)}`
      : undefined,
    onJobId: worker.onJob?.jobId,
    onJobLabel: worker.onJob?.label,
    onJobReference: worker.onJob?.reference ?? undefined,
    onSiteSince: worker.onJob ? timeLabel(worker.onJob.since) : undefined,
    onSiteMinutes: worker.onJob?.minutes,
    todayCaptures: worker.todayCaptures,
    lastCapture: worker.lastCapture
      ? `${timeLabel(worker.lastCapture.at)} · ${worker.lastCapture.summary}`
      : undefined,
    openQuestion: worker.openQuestion
      ? {
          text: worker.openQuestion.text,
          askedAt: timeAgo(minutesAgo(worker.openQuestion.askedAt)),
        }
      : undefined,
    reminderNote: worker.reminderNote ?? undefined,
    threadId: worker.threadId ?? undefined,
  };
}
