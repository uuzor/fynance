import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  byOrg,
  fail,
  getByUuid,
  getOrg,
  getSettingsDto,
  jobLabel,
  markOnboardingStepCompleted,
  newId,
  nowIso,
  type Ctx,
} from "./lib";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function dateInZone(value: Date | string, timeZone: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const part = (type: string) =>
      parts.find((entry) => entry.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function mediaLabel(mediaRefs: any): string {
  const refs = Array.isArray(mediaRefs) ? mediaRefs : [];
  const types = refs.map((ref) => String(ref?.contentType ?? ""));
  if (types.some((type) => type.startsWith("audio/"))) return "Voice note";
  if (types.some((type) => type.startsWith("image/"))) return "Photo";
  return "Media";
}

export const createManual = mutation({
  args: {
    orgId: v.string(),
    name: v.string(),
    phone: v.string(),
    requestedChannel: v.optional(
      v.union(v.literal("sms"), v.literal("whatsapp"), v.null()),
    ),
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const workers = await byOrg(ctx, "worker", args.orgId);
    if (workers.some((row) => row.phone_e164 === args.phone)) {
      fail("conflict", "A worker with this phone number already exists");
    }
    const settings = await getSettingsDto(ctx, args.orgId);
    let channel: "sms" | "whatsapp" =
      args.requestedChannel ??
      (settings.defaultChannel === "whatsapp" ? "whatsapp" : "sms");
    if (channel === "sms" && !settings.smsEnabled && settings.whatsappEnabled) {
      channel = "whatsapp";
    }
    if (
      channel === "whatsapp" &&
      !settings.whatsappEnabled &&
      settings.smsEnabled
    ) {
      channel = "sms";
    }
    const id = newId();
    await ctx.db.insert("worker", {
      id,
      org_id: args.orgId,
      source_provider: "manual",
      source_external_id: `manual:${newId()}`,
      display_name: args.name,
      is_active: true,
      loaded_rate_cents: null,
      qbo_employee_id: null,
      phone_e164: args.phone,
      preferred_channel: channel,
    });
    await markOnboardingStepCompleted(ctx, args.orgId, "team");
    return { id, channel, orgName: org.name };
  },
});

export const resendTarget = query({
  args: { orgId: v.string(), workerId: v.string() },
  handler: async (ctx, args) => {
    const worker = await getByUuid(ctx, "worker", args.workerId);
    if (!worker || worker.org_id !== args.orgId) return null;
    const org = await getByUuid(ctx, "org", args.orgId);
    return {
      id: worker.id,
      display_name: worker.display_name,
      phone_e164: worker.phone_e164,
      org_name: org?.name ?? "",
    };
  },
});

async function listWorkers(ctx: Ctx, orgId: string) {
  const now = nowIso();
  const org = await getOrg(ctx, orgId);
  const today = dateInZone(new Date(now), org.timezone ?? "UTC");
  const [
    workers,
    messages,
    pending,
    settings,
    jobs,
    costs,
    allocations,
    visits,
    assignments,
    days,
  ] = await Promise.all([
    byOrg(ctx, "worker", orgId),
    byOrg(ctx, "channel_message", orgId),
    byOrg(ctx, "channel_pending_confirm", orgId),
    getSettingsDto(ctx, orgId),
    byOrg(ctx, "job", orgId),
    byOrg(ctx, "cost_record", orgId),
    byOrg(ctx, "cost_allocation", orgId),
    byOrg(ctx, "job_visit", orgId),
    byOrg(ctx, "visit_assignment", orgId),
    byOrg(ctx, "job_worker_day", orgId),
  ]);

  const jobById = new Map(jobs.map((row) => [row.id, row]));
  const costById = new Map(costs.map((row) => [row.id, row]));
  const visitById = new Map(visits.map((row) => [row.id, row]));
  const messageByWorker = new Map<string, any[]>();
  for (const message of messages) {
    if (!message.worker_id) continue;
    const list = messageByWorker.get(message.worker_id) ?? [];
    list.push(message);
    messageByWorker.set(message.worker_id, list);
  }
  const pendingByWorker = new Map<string, any>();
  for (const row of pending) {
    if (row.expires_at > now && row.worker_id)
      pendingByWorker.set(row.worker_id, row);
  }

  const result = workers.map((worker) => {
    const workerMessages = messageByWorker.get(worker.id) ?? [];
    const sorted = [...workerMessages].sort((a, b) =>
      String(b.received_at).localeCompare(String(a.received_at)),
    );
    const lastChannel = sorted[0]?.channel ?? null;
    const preferred =
      worker.source_provider === "manual" ? worker.preferred_channel : null;
    const optedOut = workerMessages.some(
      (row) =>
        row.status === "rejected" ||
        String(row.body ?? "")
          .trim()
          .toUpperCase() === "STOP",
    );
    const connected = workerMessages.some(
      (row) => row.direction === "inbound" && row.status === "processed",
    );
    const captureMessages = workerMessages
      .filter((row) => {
        if (row.direction !== "inbound") return false;
        const mediaCount = Number(row.media_count ?? 0);
        const mediaRefs = Array.isArray(row.media_refs) ? row.media_refs : [];
        return (
          Boolean(row.cost_record_id) || mediaCount > 0 || mediaRefs.length > 0
        );
      })
      .sort((a, b) =>
        String(b.received_at).localeCompare(String(a.received_at)),
      );
    const captureMessage = captureMessages[0];
    const captureCost = captureMessage?.cost_record_id
      ? costById.get(captureMessage.cost_record_id)
      : null;
    const firstAllocation = captureCost
      ? allocations
          .filter((row) => row.cost_record_id === captureCost.id)
          .sort((a, b) =>
            String(a.created_at).localeCompare(String(b.created_at)),
          )[0]
      : null;
    const captureJob = firstAllocation
      ? jobById.get(firstAllocation.job_id)
      : null;
    const firstCaptureAt = captureMessages.length
      ? captureMessages.map((row) => String(row.received_at)).sort()[0]
      : null;
    const todayCaptures = captureMessages.filter(
      (row) =>
        dateInZone(String(row.received_at), org.timezone ?? "UTC") === today,
    ).length;

    const siteAssignment = assignments
      .filter((assignment) => {
        if (assignment.worker_id !== worker.id) return false;
        const visit = visitById.get(assignment.visit_id);
        if (!visit || visit.org_id !== orgId || visit.end_at !== null)
          return false;
        if (
          !visit.start_at ||
          dateInZone(String(visit.start_at), org.timezone ?? "UTC") !== today
        )
          return false;
        const job = jobById.get(visit.job_id);
        return Boolean(
          job &&
          !["completed", "cancelled", "archived"].includes(String(job.status)),
        );
      })
      .map((assignment) => ({
        assignment,
        visit: visitById.get(assignment.visit_id)!,
      }))
      .sort((a, b) =>
        String(b.visit.start_at ?? "").localeCompare(
          String(a.visit.start_at ?? ""),
        ),
      )[0];
    const siteJob = siteAssignment
      ? jobById.get(siteAssignment.visit.job_id)
      : null;
    const day = siteAssignment
      ? days.find(
          (row) =>
            row.worker_id === worker.id &&
            row.job_id === siteAssignment.visit.job_id &&
            row.work_date === today,
        )
      : null;
    const question = pendingByWorker.get(worker.id);
    const status: "connected" | "invited" | "opted_out" =
      optedOut || !worker.is_active
        ? "opted_out"
        : connected || question
          ? "connected"
          : "invited";
    const statusLabel =
      status === "connected"
        ? "Connected"
        : status === "opted_out"
          ? "Opted out"
          : "Invited";
    const questionText = question
      ? question.state === "awaiting_amount"
        ? "What was the total on the receipt?"
        : `Which job was the $${(Number(question.amount_cents ?? 0) / 100).toFixed(2)} for?`
      : null;
    const pendingCost = question
      ? costs.find((row) => row.id === question.cost_record_id)
      : null;

    return {
      id: worker.id,
      name: worker.display_name,
      initials: initials(worker.display_name),
      role: "Crew",
      channel: lastChannel ?? preferred ?? settings.defaultChannel ?? "sms",
      phone: worker.phone_e164,
      status,
      statusLabel,
      active: worker.is_active,
      firstCaptureAt,
      todayCaptures,
      threadId: workerMessages.length > 0 ? worker.id : null,
      lastCapture: captureMessage
        ? {
            at: captureMessage.received_at,
            summary: captureCost
              ? `${captureCost.vendor_name_raw ?? "Receipt"} · $${(
                  Number(captureCost.amount_cents) / 100
                ).toFixed(
                  2,
                )} · ${captureJob ? jobLabel(captureJob) : "needs a job"}`
              : `${mediaLabel(captureMessage.media_refs)} · needs a job`,
          }
        : null,
      onJob:
        siteAssignment && siteJob
          ? {
              jobId: siteJob.id,
              label: jobLabel(siteJob),
              reference: siteJob.reference,
              since: siteAssignment.visit.start_at,
              minutes: Number(day?.minutes ?? 0),
            }
          : null,
      openQuestion:
        question && questionText
          ? {
              text:
                question.state === "awaiting_amount"
                  ? questionText
                  : `Which job was the $${(Number(pendingCost?.amount_cents ?? 0) / 100).toFixed(2)} ${
                      pendingCost?.vendor_name_raw ?? "purchase"
                    } for?`,
              askedAt: question.created_at,
            }
          : null,
      reminderNote: optedOut
        ? "Replied STOP — invite via WhatsApp instead"
        : status === "invited"
          ? "Invite not answered"
          : null,
    };
  });

  return result.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });
}

export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => await listWorkers(ctx, args.orgId),
});
