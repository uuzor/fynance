/**
 * JobOS demo seed — G&M Outdoor, landscaping install vertical.
 * Snapshot: Monday 22 December, 2:14pm. Everything on the floor reads from here.
 */

export const TODAY = {
  dayLabel: "Mon 22 Dec",
  windowLabel: "16–22 Dec",
  nowLabel: "2:14pm",
  org: "G&M Outdoor",
  timezone: "America/Chicago",
};

export const PEOPLE = {
  office: { name: "Priya Raman", role: "Office manager" },
  owner: { name: "Gabe Mercer", role: "Owner" },
};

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

export interface JobNotification {
  id: string;
  kind: "pace" | "no_capture" | "receipt" | "extra";
  kindLabel: string;
  jobId: string;
  title: string;
  detail: string;
  evidence: string[];
  timeLabel: string;
  primary: { label: string; href?: string };
}

/* ── Jobs ──────────────────────────────────────────────────── */

export const JOBS: Job[] = [
  {
    id: "1042",
    name: "Johnson install",
    customer: "Ann Johnson",
    address: "412 Maple St",
    status: "In progress",
    statusNote: "day 2 of 3",
    visitsNote: "3 visits · Dana, Miguel, Ray",
    estimate: 1250,
    materialBudget: 1000,
    labourBudget: 500,
    schedulePct: 40,
    crewOnSite: [
      { workerId: "dana", minutes: 310, since: "9:04am" },
      { workerId: "miguel", minutes: 310, since: "9:04am" },
      { workerId: "ray", minutes: 286, since: "9:28am" },
    ],
    asOf: "2:14pm",
    jobberId: "Jobber #1042",
    flags: [
      "Labour at 62% against 40% of the schedule",
      "Material budget 96% spent with one visit left",
    ],
    costs: [
      {
        id: "c-1042-1",
        vendor: "Home Depot",
        amount: 480,
        dayLabel: "Tue 16 Dec",
        source: "both",
        category: "material",
        ref: "QBO-88229",
        receipt: true,
      },
      {
        id: "c-1042-2",
        vendor: "Site One",
        amount: 308.5,
        dayLabel: "Mon 15 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88014",
      },
      {
        id: "c-1042-3",
        vendor: "Home Depot",
        amount: 142,
        dayLabel: "Thu 11 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-87880",
      },
      {
        id: "c-1042-4",
        vendor: "Ace Hardware",
        amount: 29.5,
        dayLabel: "Wed 10 Dec",
        source: "whatsapp",
        category: "material",
        receipt: true,
      },
      {
        id: "c-1042-5",
        vendor: "Timesheets · 3 crew",
        amount: 310,
        dayLabel: "Wed 17 Dec",
        source: "jobber",
        category: "labour",
      },
    ],
    timeline: [
      {
        id: "t1",
        source: "qbo",
        label: "Purchase $480.00 · Home Depot",
        detail: "QBO-88229 · matched to Dana’s receipt",
        minutesAgo: 2,
      },
      {
        id: "t2",
        source: "whatsapp",
        label: "Dana sent a receipt",
        detail: "Home Depot · $480.00",
        minutesAgo: 66,
      },
      {
        id: "t3",
        source: "sms",
        label: "Ray: “ace run for johnson”",
        detail: "$95.25 · waiting on the office",
        minutesAgo: 310,
      },
      {
        id: "t4",
        source: "jobber",
        label: "3 crew clocked in",
        detail: "Dana, Miguel, Ray · visit still open",
        minutesAgo: 312,
      },
      {
        id: "t5",
        source: "jobber",
        label: "Status changed to In progress",
        detail: "Day 2 of 3",
        minutesAgo: 330,
      },
      {
        id: "t6",
        source: "jobber",
        label: "Visit completed",
        detail: "Day 1 · Dana, Miguel",
        minutesAgo: 1576,
      },
    ],
  },
  {
    id: "1050",
    name: "Maple St hardscape",
    customer: "Tom & Ellie Boyd",
    address: "1050 Maple St",
    status: "In progress",
    statusNote: "day 4 of 7",
    visitsNote: "2 visits · Dana",
    estimate: 6400,
    materialBudget: 3200,
    labourBudget: 1800,
    schedulePct: 55,
    crewOnSite: [],
    asOf: "2:14pm",
    jobberId: "Jobber #1050",
    flags: [],
    costs: [
      {
        id: "c-1050-1",
        vendor: "Site One",
        amount: 368,
        dayLabel: "Wed 17 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88091",
      },
      {
        id: "c-1050-2",
        vendor: "Home Depot",
        amount: 312.5,
        dayLabel: "Thu 18 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88110",
      },
      {
        id: "c-1050-3",
        vendor: "Home Depot",
        amount: 342,
        dayLabel: "Fri 19 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88131",
      },
      {
        id: "c-1050-4",
        vendor: "Ewing Irrigation",
        amount: 507.5,
        dayLabel: "Tue 16 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88040",
      },
      {
        id: "c-1050-5",
        vendor: "Home Depot",
        amount: 455,
        dayLabel: "Mon 15 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88002",
      },
      {
        id: "c-1050-6",
        vendor: "Timesheets · Dana",
        amount: 918,
        dayLabel: "Mon 22 Dec",
        source: "jobber",
        category: "labour",
      },
    ],
    timeline: [
      {
        id: "t1",
        source: "jobber",
        label: "Visit closed",
        detail: "Dana · 6h on site",
        minutesAgo: 60,
      },
      {
        id: "t2",
        source: "sms",
        label: "Asked Ray which job the Ferguson delivery was for",
        detail: "No reply yet",
        minutesAgo: 322,
      },
      {
        id: "t3",
        source: "jobber",
        label: "Crew clocked in",
        detail: "Dana · 7:30am",
        minutesAgo: 404,
      },
      {
        id: "t4",
        source: "qbo",
        label: "Purchase $1,240.00 · Ferguson",
        detail: "QBO-88102 · sitting in the queue",
        minutesAgo: 1576,
      },
      {
        id: "t5",
        source: "jobber",
        label: "Material list updated",
        detail: "Ferguson drainage delivery added",
        minutesAgo: 2890,
      },
    ],
  },
  {
    id: "1058",
    name: "Willow Creek steps",
    customer: "Willow Creek HOA",
    address: "88 Willow Creek Rd",
    status: "In progress",
    statusNote: "day 1 of 2",
    visitsNote: "Visit ended 12:40pm · Miguel",
    estimate: 3800,
    materialBudget: 2100,
    labourBudget: 1100,
    schedulePct: 48,
    crewOnSite: [],
    asOf: "2:14pm",
    jobberId: "Jobber #1058",
    flags: ["Visit ended 12:40pm with nothing captured"],
    costs: [
      {
        id: "c-1058-1",
        vendor: "Ewing Irrigation",
        amount: 284,
        dayLabel: "Wed 17 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88088",
      },
      {
        id: "c-1058-2",
        vendor: "Ace Hardware",
        amount: 196,
        dayLabel: "Thu 18 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88112",
      },
      {
        id: "c-1058-3",
        vendor: "Site One",
        amount: 168.25,
        dayLabel: "Fri 19 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88133",
      },
      {
        id: "c-1058-4",
        vendor: "Site One",
        amount: 175,
        dayLabel: "Sat 20 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88151",
      },
      {
        id: "c-1058-5",
        vendor: "Site One",
        amount: 41.75,
        dayLabel: "Fri 19 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88190",
      },
      {
        id: "c-1058-6",
        vendor: "Timesheets · Miguel",
        amount: 460,
        dayLabel: "Mon 22 Dec",
        source: "jobber",
        category: "labour",
      },
    ],
    timeline: [
      {
        id: "t1",
        source: "voice",
        label: "Miguel sent a voice note",
        detail: "“three eighteen at willow creek for the steps”",
        minutesAgo: 62,
      },
      {
        id: "t2",
        source: "sms",
        label: "Asked Miguel to retake the photo",
        detail: "Receipt was too dark to read",
        minutesAgo: 61,
      },
      {
        id: "t3",
        source: "jobber",
        label: "Visit ended",
        detail: "12:40pm · nothing captured",
        minutesAgo: 94,
      },
      {
        id: "t4",
        source: "jobber",
        label: "Crew clocked in",
        detail: "Miguel · 8:50am",
        minutesAgo: 324,
      },
    ],
  },
  {
    id: "1061",
    name: "Birchwood patio",
    customer: "Ruth Callahan",
    address: "14 Birchwood Ln",
    status: "Scheduled",
    statusNote: "starts Thu 8am",
    visitsNote: "0 visits · Dana, Miguel assigned",
    estimate: 4900,
    materialBudget: 2400,
    labourBudget: 1500,
    schedulePct: 12,
    crewOnSite: [],
    asOf: "2:14pm",
    jobberId: "Jobber #1061",
    flags: [],
    costs: [],
    timeline: [
      {
        id: "t1",
        source: "jobber",
        label: "Job created",
        detail: "Deposit invoice sent · visit Thu 8am",
        minutesAgo: 2900,
      },
    ],
  },
  {
    id: "1039",
    name: "Oakridge beds",
    customer: "Pat & Sam Oakridge",
    address: "19 Oakridge Ct",
    status: "Closed",
    statusNote: "closed 12 Dec",
    visitsNote: "2 visits · Dana",
    estimate: 1850,
    materialBudget: 1000,
    labourBudget: 900,
    schedulePct: 100,
    crewOnSite: [],
    asOf: "2:14pm",
    jobberId: "Jobber #1039",
    flags: [],
    costs: [
      {
        id: "c-1039-1",
        vendor: "Home Depot",
        amount: 240,
        dayLabel: "Mon 15 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-87998",
      },
      {
        id: "c-1039-2",
        vendor: "Site One",
        amount: 219.75,
        dayLabel: "Tue 16 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88031",
      },
      {
        id: "c-1039-3",
        vendor: "Home Depot",
        amount: 214,
        dayLabel: "Fri 19 Dec",
        source: "qbo",
        category: "material",
        ref: "QBO-88129",
      },
      {
        id: "c-1039-4",
        vendor: "Timesheets · Dana",
        amount: 790,
        dayLabel: "Fri 12 Dec",
        source: "jobber",
        category: "labour",
      },
    ],
    timeline: [
      {
        id: "t1",
        source: "jobber",
        label: "Job closed",
        detail: "Invoice sent · 12 Dec",
        minutesAgo: 14400,
      },
    ],
  },
];

export const JOB_BY_ID: Record<string, Job> = Object.fromEntries(
  JOBS.map((j) => [j.id, j]),
);

export const jobLabel = (id: string) =>
  `${id} ${JOB_BY_ID[id]?.name ?? "Unknown job"}`;

/* ── The queue ─────────────────────────────────────────────── */

export const QUEUE_SEED: QueueItem[] = [
  {
    id: "ace-95",
    vendor: "Ace Hardware",
    amount: 95.25,
    dateLabel: "Wed 17 Dec",
    dayLabel: "Today",
    source: "sms",
    status: "needs_you",
    reason: "no job reference",
    arrivalLabel: "9:04am",
    sender: { workerId: "ray", name: "Ray Whitfield" },
    message: "ace run for johnson",
    messageCaption: "Ray Whitfield · 9:04am",
    receipt: "/receipts/ace-hardware.png",
    receiptAlt:
      "Photo of an Ace Hardware receipt totalling $95.25 on a truck bed liner",
    fields: { vendor: "Ace Hardware", amount: "95.25", date: "17 Dec" },
    candidates: [
      {
        jobId: "1042",
        confidence: "strong",
        reasons: [
          "Ray was on this job today",
          "Ace is on this job’s material list",
        ],
      },
      {
        jobId: "1050",
        confidence: "weak",
        reasons: ["Ace is on this job’s material list"],
        counter: "no visit that day",
      },
    ],
    caution: "goes $55.25 over the material budget",
    threadHref: "/app/chats/ray",
  },
  {
    id: "ferguson-1240",
    vendor: "Ferguson",
    amount: 1240,
    dateLabel: "Mon 15 Dec",
    dayLabel: "Mon 15",
    source: "qbo",
    status: "waiting_worker",
    reason: "asked Ray which job",
    arrivalLabel: "8:52am",
    receipt: "/receipts/ferguson.png",
    receiptAlt:
      "Ferguson Plumbing & Irrigation Supply invoice totalling $1,240.00 on a clipboard",
    receiptNote: "Invoice pulled from QuickBooks purchase QBO-88102",
    fields: { vendor: "Ferguson", amount: "1240.00", date: "15 Dec" },
    candidates: [
      {
        jobId: "1050",
        confidence: "medium",
        reasons: [
          "1050 has a Ferguson delivery on its material list",
          "material budget has $1,215 left",
        ],
        counter: "no visit on Mon 15",
      },
      {
        jobId: "1042",
        confidence: "weak",
        reasons: ["1042 also buys from Ferguson"],
        counter: "material budget is 96% spent",
      },
    ],
    qbo: { id: "QBO-88102", synced: "2:13pm · 40s ago" },
    waitingOn: {
      workerId: "ray",
      name: "Ray Whitfield",
      askedAt: "8:52am",
      question: "“Ferguson delivery — 1042 Johnson or 1050 Maple St?”",
    },
    threadHref: "/app/chats/ray",
  },
  {
    id: "siteone-dup",
    vendor: "Site One",
    amount: 41.75,
    dateLabel: "Sat 20 Dec",
    dayLabel: "Sat 20",
    source: "qbo",
    status: "duplicate",
    reason: "duplicate of $41.75 Site One",
    arrivalLabel: "2:13pm",
    receipt: "/receipts/site-one.png",
    receiptAlt:
      "SiteOne Landscape Supply receipt totalling $41.75 on a wooden workbench",
    receiptNote:
      "Card charge from QBO — no receipt attached. The photo is from the original purchase.",
    fields: { vendor: "Site One", amount: "41.75", date: "20 Dec" },
    candidates: [
      {
        jobId: "1058",
        confidence: "weak",
        reasons: ["same vendor, card and amount as QBO-88190"],
        counter: "QBO-88190 was matched to 1058 on Fri 19",
      },
    ],
    duplicateOf: {
      ref: "QBO-88190",
      vendor: "Site One",
      amount: 41.75,
      dayLabel: "Fri 19 Dec",
      jobId: "1058",
    },
    qbo: { id: "QBO-88207", synced: "2:13pm · 40s ago" },
  },
];

/** Arrivals that land while you are mid-decision. They wait behind the pill. */
export const QUEUE_BUFFER_SEED: QueueItem[] = [
  {
    id: "willow-318",
    vendor: "Unread receipt",
    amount: 318,
    dateLabel: "Mon 22 Dec",
    dayLabel: "Today",
    source: "voice",
    status: "waiting_worker",
    reason: "couldn’t read the photo",
    arrivalLabel: "1:12pm",
    sender: { workerId: "miguel", name: "Miguel Santos" },
    message:
      "voice note 0:06 — “three eighteen at willow creek for the steps, here’s the slip”",
    messageCaption: "Miguel Santos · 1:12pm",
    receipt: null,
    receiptNote:
      "Photo came through too dark to read. Asked Miguel to retake it at 1:13pm.",
    fields: { vendor: "—", amount: "318.00", date: "22 Dec" },
    candidates: [
      {
        jobId: "1058",
        confidence: "medium",
        reasons: [
          "Miguel was on this job today",
          "said “willow creek” in the voice note",
        ],
        counter: "no vendor read from the photo",
      },
    ],
    waitingOn: {
      workerId: "miguel",
      name: "Miguel Santos",
      askedAt: "1:13pm",
      question: "“Need receipt — please retake the photo.”",
    },
    threadHref: "/app/chats/miguel",
  },
  {
    id: "siteone-52",
    vendor: "Site One",
    amount: 52.1,
    dateLabel: "Mon 22 Dec",
    dayLabel: "Today",
    source: "whatsapp",
    status: "needs_you",
    reason: "no job reference",
    arrivalLabel: "2:10pm",
    sender: { workerId: "dana", name: "Dana Ruiz" },
    message: "grabbed seed and edging at site one",
    messageCaption: "Dana Ruiz · 2:10pm",
    receipt: null,
    receiptNote: "Dana sent the receipt photo in the thread at 2:10pm.",
    fields: { vendor: "Site One", amount: "52.10", date: "22 Dec" },
    candidates: [
      {
        jobId: "1042",
        confidence: "medium",
        reasons: [
          "Dana was on this job today",
          "Site One is on this job’s material list",
        ],
        counter: "material budget is 96% spent",
      },
      {
        jobId: "1058",
        confidence: "weak",
        reasons: ["Site One is on this job’s material list"],
        counter: "no visit today",
      },
    ],
    threadHref: "/app/chats/dana",
  },
  {
    id: "homedepot-67",
    vendor: "Home Depot",
    amount: 67.4,
    dateLabel: "Mon 22 Dec",
    dayLabel: "Today",
    source: "qbo",
    status: "needs_you",
    reason: "ambiguous customer",
    arrivalLabel: "2:13pm",
    receipt: null,
    receiptNote: "Card charge imported from QuickBooks. No receipt yet.",
    fields: { vendor: "Home Depot", amount: "67.40", date: "22 Dec" },
    candidates: [
      {
        jobId: "1042",
        confidence: "medium",
        reasons: [
          "Home Depot is on this job’s material list",
          "crew on site since 9:04am",
        ],
        counter: "two jobs bought from Home Depot today",
      },
      {
        jobId: "1050",
        confidence: "weak",
        reasons: ["Home Depot is on this job’s material list"],
        counter: "no visit today",
      },
    ],
    qbo: { id: "QBO-88236", synced: "2:14pm · just now" },
  },
];

/** Strong means the top candidate clears the auto-propose threshold. */
export const AUTO_PROPOSE_STRONG = true;

export const MATCHED_TODAY: MatchedEntry[] = [
  {
    id: "m1",
    vendor: "Home Depot",
    amount: 480,
    jobId: "1042",
    channel: "both",
    dayLabel: "Tue 16 Dec",
  },
  {
    id: "m2",
    vendor: "Site One",
    amount: 368,
    jobId: "1050",
    channel: "qbo",
    dayLabel: "Wed 17 Dec",
  },
  {
    id: "m3",
    vendor: "Home Depot",
    amount: 312.5,
    jobId: "1050",
    channel: "qbo",
    dayLabel: "Thu 18 Dec",
  },
  {
    id: "m4",
    vendor: "Ewing Irrigation",
    amount: 284,
    jobId: "1058",
    channel: "qbo",
    dayLabel: "Wed 17 Dec",
  },
  {
    id: "m5",
    vendor: "Home Depot",
    amount: 240,
    jobId: "1039",
    channel: "qbo",
    dayLabel: "Mon 15 Dec",
  },
  {
    id: "m6",
    vendor: "Site One",
    amount: 219.75,
    jobId: "1039",
    channel: "qbo",
    dayLabel: "Tue 16 Dec",
  },
  {
    id: "m7",
    vendor: "Ace Hardware",
    amount: 196,
    jobId: "1058",
    channel: "qbo",
    dayLabel: "Thu 18 Dec",
  },
  {
    id: "m8",
    vendor: "Home Depot",
    amount: 342,
    jobId: "1050",
    channel: "qbo",
    dayLabel: "Fri 19 Dec",
  },
  {
    id: "m9",
    vendor: "Site One",
    amount: 168.25,
    jobId: "1058",
    channel: "qbo",
    dayLabel: "Fri 19 Dec",
  },
  {
    id: "m10",
    vendor: "Home Depot",
    amount: 455,
    jobId: "1050",
    channel: "qbo",
    dayLabel: "Mon 15 Dec",
  },
  {
    id: "m11",
    vendor: "Ewing Irrigation",
    amount: 507.5,
    jobId: "1050",
    channel: "qbo",
    dayLabel: "Tue 16 Dec",
  },
  {
    id: "m12",
    vendor: "Ace Hardware",
    amount: 218,
    jobId: "1042",
    channel: "whatsapp",
    dayLabel: "Thu 18 Dec",
  },
  {
    id: "m13",
    vendor: "Site One",
    amount: 175,
    jobId: "1058",
    channel: "qbo",
    dayLabel: "Sat 20 Dec",
  },
  {
    id: "m14",
    vendor: "Home Depot",
    amount: 214,
    jobId: "1039",
    channel: "qbo",
    dayLabel: "Fri 19 Dec",
  },
];

export const MATCHED_TODAY_BASE = {
  count: MATCHED_TODAY.length,
  total: MATCHED_TODAY.reduce((sum, m) => sum + m.amount, 0),
  entries: MATCHED_TODAY,
};

export const WHY_OPTIONS = [
  "Wrong job",
  "Wrong amount",
  "Not a job cost",
  "Duplicate",
] as const;

/* ── Crew / workers ────────────────────────────────────────── */

export const WORKERS: Worker[] = [
  {
    id: "dana",
    name: "Dana Ruiz",
    initials: "DR",
    role: "Crew lead",
    channel: "whatsapp",
    phone: "+1 (512) 555-0142",
    status: "connected",
    statusLabel: "Connected",
    firstCaptureLabel: "First capture 18 Nov",
    onJobId: "1042",
    onSiteSince: "9:04am",
    onSiteMinutes: 310,
    onSiteAsOf: "2:14pm",
    todayCaptures: 2,
    lastCapture: "1:08pm · Home Depot $480 · matched to 1042",
  },
  {
    id: "miguel",
    name: "Miguel Santos",
    initials: "MS",
    role: "Install crew",
    channel: "whatsapp",
    phone: "+1 (512) 555-0163",
    status: "connected",
    statusLabel: "Connected",
    firstCaptureLabel: "First capture 2 Dec",
    onJobId: "1042",
    onSiteSince: "9:04am",
    onSiteMinutes: 310,
    onSiteAsOf: "2:14pm",
    todayCaptures: 1,
    lastCapture: "1:12pm · Willow Creek voice note · photo unread",
    openQuestion: {
      text: "Photo too dark — asked to retake at 1:13pm",
      askedAt: "1:13pm",
    },
  },
  {
    id: "ray",
    name: "Ray Whitfield",
    initials: "RW",
    role: "Install crew",
    channel: "sms",
    phone: "+1 (512) 555-0177",
    status: "connected",
    statusLabel: "Connected",
    firstCaptureLabel: "First capture 21 Nov",
    onJobId: "1042",
    onSiteSince: "9:28am",
    onSiteMinutes: 286,
    onSiteAsOf: "2:14pm",
    todayCaptures: 2,
    lastCapture: "9:04am · Ace $95.25 · needs a job",
    openQuestion: {
      text: "“Ferguson — 1042 or 1050?” asked 8:52am",
      askedAt: "8:52am",
    },
  },
  {
    id: "marta",
    name: "Marta Silva",
    initials: "MS",
    role: "Install crew",
    channel: "whatsapp",
    phone: "+1 (512) 555-0119",
    status: "connected",
    statusLabel: "Connected",
    firstCaptureLabel: "First capture 14 Nov",
    todayCaptures: 0,
    lastCapture: "Yesterday · Site One $175 · matched to 1058",
  },
  {
    id: "cole",
    name: "Cole Bennett",
    initials: "CB",
    role: "Install crew",
    channel: "whatsapp",
    phone: "+1 (512) 555-0154",
    status: "opened",
    statusLabel: "Opened",
    todayCaptures: 0,
    reminderNote: "1 reminder sent · Mon 8:02am",
    openQuestion: {
      text: "Opened the chat, never connected",
      askedAt: "Mon 8:02am",
    },
  },
  {
    id: "luis",
    name: "Luis Ortega",
    initials: "LO",
    role: "Install crew",
    channel: "sms",
    phone: "+1 (512) 555-0188",
    status: "invited",
    statusLabel: "Invited",
    todayCaptures: 0,
    reminderNote: "Invite sent · Sun 5:00pm",
  },
  {
    id: "devon",
    name: "Devon Price",
    initials: "DP",
    role: "Install crew",
    channel: "sms",
    phone: "+1 (512) 555-0191",
    status: "opted_out",
    statusLabel: "Opted out",
    todayCaptures: 0,
    reminderNote: "Replied STOP · invite via WhatsApp",
  },
];

export const WORKER_BY_ID: Record<string, Worker> = Object.fromEntries(
  WORKERS.map((w) => [w.id, w]),
);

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

/* ── Inbox threads ─────────────────────────────────────────── */

export const THREADS: Thread[] = [
  {
    id: "dana",
    name: "Dana Ruiz",
    sub: "1042 Johnson install · WhatsApp",
    channel: "whatsapp",
    status: "done",
    timeLabel: "1:08pm",
    preview: "Johnson · $480 ✓",
    amountLabel: "$480.00",
    windowNote: "WhatsApp window open · 22h left",
    messages: [
      {
        id: "d1",
        from: "worker",
        timeLabel: "1:04pm",
        text: "home depot run for johnson — drain rock and pipe",
      },
      {
        id: "d2",
        from: "system",
        timeLabel: "1:04pm",
        parse: {
          read: "$480.00 · Home Depot · 16 Dec",
          job: {
            label: "1042 Johnson install · Dana on site now",
            jobId: "1042",
            dots: 3,
          },
          outcome: "cost_record created · awaiting reply",
          tone: "wait",
        },
      },
      {
        id: "d3",
        from: "office",
        timeLabel: "1:07pm",
        text: "Y",
        template: "quick reply",
      },
      {
        id: "d4",
        from: "system",
        timeLabel: "1:08pm",
        parse: {
          read: "Allocated to 1042 · confirmed by Dana",
          job: {
            label: "Matched to QBO purchase $480.00",
            jobId: "1042",
            dots: 3,
          },
          outcome: "goes out in tonight’s QuickBooks batch",
          tone: "ok",
        },
      },
    ],
  },
  {
    id: "ray",
    name: "Ray Whitfield",
    sub: "Needs a job · $95.25",
    channel: "sms",
    status: "needs_reply",
    timeLabel: "9:04am",
    preview: "ace run for johnson",
    amountLabel: "$95.25",
    windowNote: "SMS · opt-in YES on file · STOP to opt out",
    messages: [
      {
        id: "r1",
        from: "office",
        timeLabel: "8:52am",
        template: "Nudge · which job?",
        text: "Which job was the $1,240 Ferguson delivery for? Reply 1 for 1042 Johnson or 2 for 1050 Maple St.",
      },
      {
        id: "r2",
        from: "worker",
        timeLabel: "9:04am",
        image: "/receipts/ace-hardware.png",
        imageAlt: "Ace Hardware receipt for $95.25",
      },
      {
        id: "r3",
        from: "worker",
        timeLabel: "9:04am",
        text: "ace run for johnson",
      },
      {
        id: "r4",
        from: "system",
        timeLabel: "9:04am",
        parse: {
          read: "$95.25 · Ace Hardware · 17 Dec",
          job: {
            label: "1042 Johnson install · Ray on site now",
            jobId: "1042",
            dots: 2,
          },
          outcome: "cost_record created · needs the office",
          tone: "wait",
        },
      },
    ],
  },
  {
    id: "miguel",
    name: "Miguel Santos",
    sub: "1058 Willow Creek · voice note",
    channel: "whatsapp",
    status: "waiting",
    timeLabel: "1:13pm",
    preview: "voice note · couldn’t read photo",
    amountLabel: "$318.00",
    windowNote: "WhatsApp window open · 22h left",
    messages: [
      {
        id: "m1",
        from: "worker",
        timeLabel: "1:12pm",
        voice: { duration: "0:06" },
        text: "“three eighteen at willow creek for the steps, here’s the slip”",
      },
      {
        id: "m2",
        from: "system",
        timeLabel: "1:12pm",
        parse: {
          read: "$318.00 · vendor unread · 22 Dec",
          job: {
            label: "1058 Willow Creek steps · Miguel on site today",
            jobId: "1058",
            dots: 2,
          },
          outcome: "could not read the photo · asked for a retake",
          tone: "wait",
        },
      },
      {
        id: "m3",
        from: "office",
        timeLabel: "1:13pm",
        template: "Need receipt",
        text: "Need receipt — can you retake the photo? It came through too dark.",
      },
    ],
  },
  {
    id: "unknown",
    name: "+1 (512) 555-0198",
    sub: "Unknown number · quarantined",
    channel: "unknown",
    status: "quarantine",
    timeLabel: "2:02pm",
    preview: "hey its mike. put the mulch on the maple…",
    windowNote: "Held for the office",
    messages: [
      {
        id: "u1",
        from: "worker",
        timeLabel: "2:02pm",
        text: "hey its mike. put the mulch on the maple street job, 4 bags",
      },
      {
        id: "u2",
        from: "system",
        timeLabel: "2:02pm",
        parse: {
          read: "No amount · no receipt · sender not in crew list",
          job: { label: "Quarantined — nothing matched", dots: 1 },
          outcome: "waiting for the office to approve or block this number",
          tone: "info",
        },
      },
    ],
  },
];

export const THREAD_BY_ID: Record<string, Thread> = Object.fromEntries(
  THREADS.map((t) => [t.id, t]),
);

/* ── Notifications (the four exception types) ──────────────── */

export const NOTIFICATIONS: JobNotification[] = [
  {
    id: "pace-1042",
    kind: "pace",
    kindLabel: "Pace",
    jobId: "1042",
    title: "Labour is at 62% against 40% of the schedule",
    detail: "3 crew on site since 9:04am; the visit is still open.",
    evidence: [
      "Jobber: 3 crew clocked in · 9:04am",
      "Jobber timesheets: 18.5 h on this job",
      "Labour: 62% of $500 budget",
    ],
    timeLabel: "3h ago",
    primary: { label: "Message Dana", href: "/app/chats/dana" },
  },
  {
    id: "capture-1058",
    kind: "no_capture",
    kindLabel: "No capture",
    jobId: "1058",
    title: "Visit ended 12:40pm with nothing captured",
    detail: "Nudge goes to Miguel only, whose visit just ended.",
    evidence: [
      "Jobber: visit ended 12:40pm",
      "Jobber: Miguel clocked out 12:43pm",
      "Zero receipts for this visit",
    ],
    timeLabel: "1h ago",
    primary: { label: "Nudge Miguel", href: "/app/chats/miguel" },
  },
  {
    id: "receipt-1058",
    kind: "receipt",
    kindLabel: "Receipt outstanding",
    jobId: "1058",
    title: "$318.00 receipt is unreadable",
    detail:
      "Amount from Miguel’s voice note. Photo too dark to read the vendor.",
    evidence: [
      "WhatsApp voice note · 1:12pm",
      "Retake requested 1:13pm",
      "Cost stays unknown until it lands",
    ],
    timeLabel: "1h ago",
    primary: { label: "Open thread", href: "/app/chats/miguel" },
  },
  {
    id: "extra-1042",
    kind: "extra",
    kindLabel: "Extra to bill",
    jobId: "1042",
    title: "1 extra to bill: drainage, requested on site",
    detail: "Requested on site at 2:00pm, flagged by Gabe at 2:02pm.",
    evidence: [
      "Owner flag · 2:02pm",
      "Estimated $340 · not yet a change order",
      "Sits in Close the day until billed",
    ],
    timeLabel: "12m ago",
    primary: { label: "Raise change order", href: "/app/today?tab=close-day" },
  },
];

/* ── Close the day seeds ───────────────────────────────────── */

export const CLOSE_DAY_EXTRAS = [
  {
    id: "extra-drainage",
    jobId: "1042",
    title: "Extra drainage behind the garage",
    detail: "Requested on site at 2:00pm · flagged by Gabe 2:02pm",
    estimate: 340,
  },
];

export const CLOSE_MONTH_CHECKLIST = [
  {
    id: "cm1",
    label: "Reconcile QuickBooks purchases to cost records",
    detail: "38 purchases read · 38 accounted for",
    done: true,
  },
  {
    id: "cm2",
    label: "Close outstanding receipts over $100",
    detail: "2 items · Ace $95.25, Willow Creek $318.00",
    done: false,
  },
  {
    id: "cm3",
    label: "Send the December QuickBooks batch",
    detail: "Explicit batch · nothing writes silently",
    done: false,
  },
  {
    id: "cm4",
    label: "Bill approved change orders",
    detail: "1 change order drafted for 1042",
    done: false,
  },
  {
    id: "cm5",
    label: "Review labour against schedule by job",
    detail: "2 jobs finished above 60% labour",
    done: false,
  },
  {
    id: "cm6",
    label: "Export the month for the bookkeeper",
    detail: "CSV + QuickBooks batch receipt",
    done: false,
  },
];

/* ── Connections ───────────────────────────────────────────── */

export const CONNECTIONS = [
  {
    id: "jobber",
    name: "Jobber",
    role: "Jobs, crew, visits and timesheets. Scheduling stays in Jobber.",
    status: "Connected",
    lastSync: "12s ago",
    permission: "Read jobs, crew and expenses. Never changes your schedule.",
    probes: [
      { label: "Read jobs", result: "5 open · 1 closed in 90 days", ok: true },
      { label: "Read crew", result: "7 workers · 3 on site now", ok: true },
      { label: "Read timesheets", result: "Synced 2:13pm", ok: true },
      {
        label: "Write schedule",
        result: "Not requested — scheduling stays in Jobber",
        ok: false,
      },
    ],
  },
  {
    id: "qbo",
    name: "QuickBooks Online",
    role: "Purchases arrive as card charges. Approved costs go back as one batch.",
    status: "Connected",
    lastSync: "40s ago",
    permission: "Read purchases. Adds job costs you approve only.",
    probes: [
      { label: "Read purchases", result: "90 days · 38 charges", ok: true },
      { label: "Read vendors", result: "Matched to 11 suppliers", ok: true },
      {
        label: "Write job costs",
        result: "Batch only · last sent Fri 5:52pm (12 entries)",
        ok: true,
      },
    ],
  },
  {
    id: "sms",
    name: "Twilio SMS",
    role: "Owned number +1 (512) 555-0100. Requires 10DLC registration.",
    status: "Registered",
    lastSync: "live",
    permission: "Crew opt in with YES. One reminder a day, quiet hours.",
    probes: [
      {
        label: "10DLC campaign",
        result: "Approved · registered 28 Nov",
        ok: true,
      },
      { label: "Opt-in on file", result: "4 of 5 SMS workers", ok: true },
      { label: "Opted out", result: "Devon Price · STOP", ok: false },
    ],
  },
  {
    id: "whatsapp",
    name: "WhatsApp Business",
    role: "Owned number +1 (512) 555-0100. A pre-filled “Hi” opens the 24-hour window; templates cover the rest.",
    status: "Connected",
    lastSync: "live",
    permission: "Outside 24h needs an approved template.",
    probes: [
      { label: "Number", result: "+1 (512) 555-0100 · verified", ok: true },
      { label: "receipt_request template", result: "Approved", ok: true },
      {
        label: "visit_nudge template",
        result: "In review · submitted 19 Dec",
        ok: false,
      },
    ],
  },
];
