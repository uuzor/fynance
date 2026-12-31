import { v } from "convex/values";
import { query } from "./_generated/server";
import { byOrg, getSettingsDto, jobLabel, nowIso, type Ctx } from "./lib";

function unknownId(number: string | null): string {
  return `unknown-${(number ?? "sender").replace(/\D/g, "").slice(-10) || "sender"}`;
}

function previewOf(body: string | null, mediaRefs: any): string {
  const text = body?.trim();
  if (text) return text.length > 72 ? `${text.slice(0, 71)}…` : text;
  const media = Array.isArray(mediaRefs) ? mediaRefs : [];
  if (media.some((item) => String(item.contentType ?? "").startsWith("audio/")))
    return "Voice note";
  return media.length > 0 ? "Photo" : "No text";
}

const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

function whatsappWindowExpiresAt(rows: any[]): string | null {
  const lastInbound = rows
    .filter(
      (row) =>
        row.message.channel === "whatsapp" &&
        row.message.direction === "inbound",
    )
    .map((row) => String(row.message.received_at))
    .sort((a, b) => b.localeCompare(a))[0];
  if (!lastInbound) return null;
  const received = new Date(lastInbound).getTime();
  return Number.isFinite(received)
    ? new Date(received + WHATSAPP_WINDOW_MS).toISOString()
    : null;
}

function nextChannelFor(
  preferred: "sms" | "whatsapp",
  windowOpen: boolean,
  settings: { smsEnabled: boolean; whatsappEnabled: boolean },
): "sms" | "whatsapp" {
  if (preferred === "whatsapp") {
    if (!settings.whatsappEnabled)
      return settings.smsEnabled ? "sms" : "whatsapp";
    if (!windowOpen) return settings.smsEnabled ? "sms" : "whatsapp";
    return "whatsapp";
  }
  if (!settings.smsEnabled) {
    return settings.whatsappEnabled && windowOpen ? "whatsapp" : "sms";
  }
  return "sms";
}

function windowNoteFor(
  preferred: "sms" | "whatsapp",
  windowOpen: boolean,
  expiresAt: string | null,
  settings: { smsEnabled: boolean; whatsappEnabled: boolean },
): string {
  if (!settings.smsEnabled && !settings.whatsappEnabled)
    return "No outbound channel enabled";
  if (preferred === "sms") {
    return settings.smsEnabled
      ? "SMS · opt-in on file"
      : windowOpen
        ? "SMS off · WhatsApp window open"
        : "SMS off · WhatsApp window closed";
  }
  if (!settings.whatsappEnabled)
    return settings.smsEnabled ? "SMS · opt-in on file" : "WhatsApp off";
  if (!windowOpen) {
    return settings.smsEnabled
      ? "WhatsApp window closed · SMS until they reply on WhatsApp"
      : "WhatsApp window closed · template required";
  }
  const hours = expiresAt
    ? Math.max(
        0,
        Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 3_600_000),
      )
    : 0;
  return `WhatsApp window open · ${hours}h left`;
}

async function loadThreads(ctx: Ctx, orgId: string) {
  const [
    messages,
    pending,
    workers,
    records,
    allocations,
    jobs,
    attachments,
    settings,
  ] = await Promise.all([
    byOrg(ctx, "channel_message", orgId),
    byOrg(ctx, "channel_pending_confirm", orgId),
    byOrg(ctx, "worker", orgId),
    byOrg(ctx, "cost_record", orgId),
    byOrg(ctx, "cost_allocation", orgId),
    byOrg(ctx, "job", orgId),
    byOrg(ctx, "attachment", orgId),
    getSettingsDto(ctx, orgId),
  ]);

  const workerById = new Map(workers.map((row) => [row.id, row]));
  const recordById = new Map(records.map((row) => [row.id, row]));
  const jobById = new Map(jobs.map((row) => [row.id, row]));
  const now = nowIso();
  const pendingMap = new Map(
    pending
      .filter((row) => row.worker_id && row.expires_at > now)
      .map((row) => [row.worker_id as string, row]),
  );

  const sortedMessages = [...messages].sort((a, b) => {
    const at = String(a.received_at).localeCompare(String(b.received_at));
    return at !== 0 ? at : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const groups = new Map<string, any[]>();
  for (const message of sortedMessages) {
    const key = message.worker_id ?? unknownId(message.from_number);
    const list = groups.get(key) ?? [];
    list.push(message);
    groups.set(key, list);
  }

  return [...groups.entries()].map(([id, rawMessages]) => {
    const rows = rawMessages.map((message) => {
      const worker = message.worker_id
        ? workerById.get(message.worker_id)
        : null;
      const cost = message.cost_record_id
        ? recordById.get(message.cost_record_id)
        : null;
      const allocs = cost
        ? allocations
            .filter((row) => row.cost_record_id === cost.id)
            .sort((a, b) =>
              String(a.created_at).localeCompare(String(b.created_at)),
            )
        : [];
      const job = allocs[0] ? jobById.get(allocs[0].job_id) : null;
      const attachmentsForCost = cost
        ? attachments
            .filter((row) => row.cost_record_id === cost.id)
            .sort((a, b) =>
              String(a.created_at).localeCompare(String(b.created_at)),
            )
        : [];
      const attachment = attachmentsForCost[0] ?? null;
      return {
        message,
        worker,
        cost,
        job,
        attachment,
      };
    });
    const last = rows[rows.length - 1];
    const workerId = last.message.worker_id;
    const question = workerId ? pendingMap.get(workerId) : undefined;
    const lastCost =
      [...rows].reverse().find((row) => row.message.cost_record_id) ?? null;
    const channel = workerId ? last.message.channel : "unknown";
    const lastInbound = [...rows]
      .reverse()
      .find((row) => row.message.direction === "inbound");
    const lastOutbound = [...rows]
      .reverse()
      .find((row) => row.message.direction === "outbound");
    const pendingReply =
      lastInbound &&
      (!lastOutbound ||
        lastInbound.message.received_at >= lastOutbound.message.received_at);
    const status = !workerId
      ? "quarantine"
      : question
        ? "waiting"
        : pendingReply
          ? "needs_reply"
          : lastCost?.cost?.status === "matched"
            ? "done"
            : "waiting";

    const windowExpiresAt = workerId ? whatsappWindowExpiresAt(rows) : null;
    const windowOpen = windowExpiresAt !== null && windowExpiresAt > now;
    const preferred: "sms" | "whatsapp" =
      question?.channel === "sms" || question?.channel === "whatsapp"
        ? question.channel
        : last.worker?.preferred_channel === "sms" ||
            last.worker?.preferred_channel === "whatsapp"
          ? last.worker.preferred_channel
          : settings.defaultChannel;
    const nextChannel = nextChannelFor(preferred, windowOpen, settings);
    const channelLabel =
      channel === "whatsapp"
        ? "WhatsApp"
        : channel === "sms"
          ? "SMS"
          : "Unknown sender";
    const threadJobLabel = lastCost?.job ? jobLabel(lastCost.job) : null;

    return {
      id,
      workerId,
      name:
        last.worker?.display_name ??
        last.message.from_number ??
        "Unknown number",
      sub: threadJobLabel
        ? `${threadJobLabel} · ${channelLabel}`
        : `${channelLabel} thread`,
      channel,
      nextChannel,
      status,
      lastAt: last.message.received_at,
      preview: previewOf(last.message.body, last.message.media_refs),
      amountCents:
        lastCost?.cost == null || lastCost.cost.amount_cents == null
          ? null
          : Number(lastCost.cost.amount_cents),
      jobLabel: threadJobLabel,
      whatsappWindowOpen: windowOpen,
      whatsappWindowExpiresAt: windowExpiresAt,
      windowNote: !workerId
        ? "Held for the office"
        : question
          ? question.state === "awaiting_amount"
            ? "Waiting for the receipt total"
            : "Waiting for the worker to choose a job"
          : windowNoteFor(preferred, windowOpen, windowExpiresAt, settings),
      messages: rows.map(({ message, worker, cost, job, attachment }) => ({
        id: message.id,
        from: message.direction === "inbound" ? "worker" : "office",
        at: message.received_at,
        text: message.body,
        media:
          attachment !== null
            ? [
                {
                  url: attachment.id,
                  contentType:
                    attachment.content_type ?? "application/octet-stream",
                },
              ]
            : (Array.isArray(message.media_refs) ? message.media_refs : [])
                .filter(
                  (media: any) => typeof media.url === "string" && media.url,
                )
                .map((media: any) => ({
                  url: media.url,
                  contentType: media.contentType ?? "application/octet-stream",
                })),
        cost:
          cost !== null && cost.amount_cents !== null
            ? {
                costRecordId: cost.id,
                amountCents: Number(cost.amount_cents),
                vendor: cost.vendor_name_raw,
                incurredOn: cost.incurred_on ?? message.received_at,
                status: cost.status ?? "unmatched",
                jobId: job?.id ?? null,
                jobLabel: jobLabel(job) || null,
                jobNumber: job?.job_number ?? null,
                attachmentId: attachment?.id ?? null,
              }
            : null,
      })),
    };
  });
}

export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => loadThreads(ctx, args.orgId),
});
