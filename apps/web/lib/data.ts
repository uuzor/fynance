/* ── Money helpers ─────────────────────────────────────────── */

const usdFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const usd = (n: number) => usdFmt.format(n);
export const usd0 = (n: number) => usd(Math.round(n)).replace(".00", "");

export function pct(part: number, whole: number) {
  if (whole <= 0) return 0;
  return (part / whole) * 100;
}

export function timeAgo(minutesAgo: number) {
  if (minutesAgo < 1) return "now";
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  if (minutesAgo < 1440) return `${Math.round(minutesAgo / 60)}h ago`;
  return `${Math.round(minutesAgo / 1440)}d ago`;
}

/* ── Types ─────────────────────────────────────────────────── */

export type SourceKind = "sms" | "whatsapp" | "qbo" | "jobber" | "voice";
export type ItemStatus = "needs_you" | "waiting_worker" | "duplicate";
export type Confidence = "strong" | "medium" | "weak";

export const STATUS_META: Record<ItemStatus, { label: string; hint: string }> =
  {
    needs_you: { label: "Needs you", hint: "a person has to decide" },
    waiting_worker: {
      label: "Waiting on worker",
      hint: "the bot asked, no answer yet",
    },
    duplicate: { label: "Duplicate", hint: "same charge, second time" },
  };

export const SOURCE_META: Record<SourceKind, { code: string; name: string }> = {
  sms: { code: "SMS", name: "Twilio SMS" },
  whatsapp: { code: "WA", name: "WhatsApp" },
  qbo: { code: "QBO", name: "QuickBooks Online" },
  jobber: { code: "JOB", name: "Jobber" },
  voice: { code: "VOICE", name: "Voice note" },
};

export interface Candidate {
  jobId: string;
  confidence: Confidence;
  reasons: string[];
  counter?: string;
  label?: string;
  reference?: string | null;
  jobNumber?: string | null;
  customer?: string | null;
}

export interface CostRow {
  id: string;
  vendor: string;
  amount: number;
  dayLabel: string;
  source: "qbo" | "whatsapp" | "both" | "jobber" | "sms";
  category: "material" | "labour";
  ref?: string;
  receipt?: boolean;
  fromResolution?: boolean;
}

export interface TimelineEvent {
  id: string;
  source: SourceKind;
  label: string;
  detail?: string;
  minutesAgo: number;
}

export interface CrewOnSite {
  workerId: string;
  name?: string;
  initials?: string;
  minutes: number;
  since: string;
}

export interface Job {
  id: string;
  uuid?: string;
  reference?: string;
  name: string;
  customer: string;
  address: string;
  status: "In progress" | "Scheduled" | "Closed";
  statusNote: string;
  visitsNote: string;
  estimate: number;
  materialBudget: number;
  labourBudget: number;
  knownMaterial?: number;
  knownLabour?: number;
  proposed?: number;
  schedulePct: number;
  crewOnSite: CrewOnSite[];
  asOf: string;
  jobberId: string;
  sourceProvider?: string;
  sourceExternalId?: string;
  syncedAt?: string;
  flags: string[];
  costs: CostRow[];
  timeline: TimelineEvent[];
}

export interface QueueItem {
  id: string;
  kind?: "cost_record" | "time_entry";
  vendor: string;
  amount: number;
  dateLabel: string;
  dayLabel: string;
  source: SourceKind;
  status: ItemStatus;
  reason: string;
  arrivalLabel: string;
  sender?: { workerId: string; name: string };
  message?: string;
  messageCaption?: string;
  receipt: string | null;
  receiptAlt?: string;
  receiptNote?: string;
  fields: { vendor: string; amount: string; date: string };
  candidates: Candidate[];
  caution?: string;
  duplicateOf?: {
    ref: string;
    vendor: string;
    amount: number;
    dayLabel: string;
    jobId: string;
  };
  qbo?: { id: string; synced: string };
  waitingOn?: {
    workerId: string;
    name: string;
    askedAt: string;
    question: string;
  };
  threadHref?: string;
}

export interface MatchedEntry {
  id: string;
  vendor: string;
  amount: number;
  jobId: string;
  jobReference?: string | null;
  channel: "qbo" | "whatsapp" | "both";
  dayLabel: string;
}

export interface ThreadMessage {
  id: string;
  from: "worker" | "office" | "system";
  timeLabel: string;
  text?: string;
  image?: string;
  images?: string[];
  imageAlt?: string;
  audio?: { src: string; contentType: string };
  voice?: { duration: string };
  parse?: {
    read: string;
    job: { label: string; jobId?: string; dots: 1 | 2 | 3 };
    outcome: string;
    tone: "ok" | "wait" | "info";
  };
  template?: string;
}

export interface Thread {
  id: string;
  name: string;
  sub: string;
  channel: "sms" | "whatsapp" | "unknown";
  nextChannel?: "sms" | "whatsapp";
  whatsappWindowOpen?: boolean;
  status: "done" | "waiting" | "needs_reply" | "quarantine";
  timeLabel: string;
  preview: string;
  amountLabel?: string;
  windowNote?: string;
  messages: ThreadMessage[];
}

export interface Worker {
  id: string;
  name: string;
  initials: string;
  role: string;
  channel: "whatsapp" | "sms";
  phone: string;
  status: "connected" | "invited" | "opened" | "failed" | "opted_out";
  statusLabel: string;
  firstCaptureLabel?: string;
  onJobId?: string;
  onJobLabel?: string;
  onJobReference?: string;
  onSiteSince?: string;
  onSiteMinutes?: number;
  onSiteAsOf?: string;
  todayCaptures: number;
  lastCapture?: string;
  openQuestion?: { text: string; askedAt: string };
  reminderNote?: string;
  threadId?: string;
}

/* ── Jobs ──────────────────────────────────────────────────── */

export const WHY_OPTIONS = [
  "Wrong job",
  "Wrong amount",
  "Not a job cost",
  "Duplicate",
] as const;

/* ── Crew / workers ────────────────────────────────────────── */

export const WORKER_STATUS_TONE: Record<
  Worker["status"],
  "ok" | "blue" | "muted" | "bad"
> = {
  connected: "ok",
  opened: "blue",
  invited: "muted",
  failed: "bad",
  opted_out: "bad",
};
