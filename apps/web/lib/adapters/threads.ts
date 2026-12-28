import type { Thread, ThreadMessage } from "@/lib/data";
import type { ApiThread, ApiThreadCost, ApiThreadMessage } from "@/lib/api";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ??
  (typeof window === "undefined"
    ? "http://localhost:3001"
    : window.location.origin);

function timeLabel(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  })
    .format(date)
    .replace("AM", "am")
    .replace("PM", "pm");
}

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function mediaUrl(url: string): string {
  if (!url) return "";
  if (/^(https?:|data:|\/)/i.test(url)) return url;
  return `${API_URL}/api/attachments/${encodeURIComponent(url)}`;
}

function parseCard(cost: ApiThreadCost, at: string): ThreadMessage {
  const moneyLabel = money(cost.amountCents);
  const vendor = cost.vendor?.trim();
  const read = [moneyLabel, vendor || "No vendor", cost.incurredOn].join(" · ");
  const jobName =
    cost.jobLabel ||
    cost.jobNumber ||
    (cost.jobId ? `Job ${cost.jobId}` : null);
  const matched = cost.status === "matched";
  return {
    id: `${cost.costRecordId}-parse`,
    from: "system",
    timeLabel: timeLabel(at),
    parse: {
      read,
      job: {
        label: jobName ?? "No job chosen yet",
        jobId: cost.jobId ?? undefined,
        dots: cost.jobId ? 3 : 1,
      },
      outcome: matched
        ? `Allocated to ${jobName ?? "the job"}`
        : cost.jobId
          ? "Cost record created · waiting for confirmation"
          : "Cost record created · needs a job",
      tone: matched ? "ok" : cost.jobId ? "wait" : "info",
    },
  };
}

function toMessage(message: ApiThreadMessage): ThreadMessage[] {
  const images = message.media
    .filter((media) => media.contentType.startsWith("image/"))
    .map((media) => mediaUrl(media.url))
    .filter(Boolean);
  const audio = message.media.find((media) =>
    media.contentType.startsWith("audio/"),
  );
  const imageOwner = message.from === "worker" ? "worker" : "office";
  const base: ThreadMessage = {
    id: message.id,
    from: message.from,
    timeLabel: timeLabel(message.at),
    text: message.text?.trim() || undefined,
    image: images[0],
    images: images.length > 0 ? images : undefined,
    imageAlt:
      images.length > 0 ? `Receipt photo from ${imageOwner}` : undefined,
    audio: audio
      ? { src: mediaUrl(audio.url), contentType: audio.contentType }
      : undefined,
  };
  return message.cost ? [base, parseCard(message.cost, message.at)] : [base];
}

export function toThread(thread: ApiThread): Thread {
  return {
    id: thread.id,
    name: thread.name,
    sub: thread.sub,
    channel: thread.channel,
    nextChannel: thread.nextChannel,
    whatsappWindowOpen: thread.whatsappWindowOpen,
    status: thread.status,
    timeLabel: timeLabel(thread.lastAt),
    preview: thread.preview,
    amountLabel:
      thread.amountCents == null ? undefined : money(thread.amountCents),
    windowNote: thread.windowNote,
    messages: thread.messages.flatMap(toMessage),
  };
}
