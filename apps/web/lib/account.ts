/**
 * Demo-grade account + onboarding store.
 *
 * No backend integration is connected in this project, so accounts, the active
 * session and onboarding progress live in localStorage. Everything the UI
 * needs is behind these helpers so a real auth/database integration can
 * replace the storage layer without touching the screens.
 */

export type IntegrationKey = "jobber" | "quickbooks" | "whatsapp";

export interface IntegrationRecord {
  status: "connected" | "skipped";
  detail?: string;
  number?: string;
  at?: string;
}

export interface Invite {
  id: string;
  name: string;
  phone: string;
  channel: "whatsapp" | "sms";
}

export type OnboardingStepId =
  "company" | "team-size" | "jobber" | "quickbooks" | "whatsapp" | "team";

export interface OnboardingStepMeta {
  id: OnboardingStepId;
  label: string;
  hint: string;
}

export const ONBOARDING_STEPS: OnboardingStepMeta[] = [
  { id: "company", label: "Company name", hint: "What the office is called" },
  {
    id: "team-size",
    label: "Amount of employees",
    hint: "How many people work here",
  },
  { id: "jobber", label: "Connect Jobber", hint: "Jobs, crew and scheduling" },
  {
    id: "quickbooks",
    label: "Connect QuickBooks",
    hint: "Purchases and approved costs",
  },
  {
    id: "whatsapp",
    label: "Connect WhatsApp",
    hint: "Receipts from the field",
  },
  { id: "team", label: "Add employees", hint: "Add your crew or send invites" },
];

export interface OnboardingState {
  step: OnboardingStepId;
  companyName: string;
  employeeCount: number | null;
  integrations: Record<IntegrationKey, IntegrationRecord | null>;
  invites: Invite[];
  invitesSentAt: string | null;
  completedAt: string | null;
}

export interface Account {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  role?: "owner" | "office" | "technician";
}

export interface StoredAccount extends Account {
  passwordHash: string;
}

export interface ProviderMeta {
  name: string;
  blurb: string;
  permission: string;
  cta: string;
  busyLabel: string;
  connectedDetail: string;
  skipNote: string;
  note: string;
  recommended?: boolean;
}

export const PROVIDERS: Record<IntegrationKey, ProviderMeta> = {
  jobber: {
    name: "Jobber",
    blurb:
      "Jobber owns jobs, crew and scheduling. Connect it first so field purchases have somewhere to land.",
    permission:
      "We read jobs, crew and expenses — and we never change your schedule.",
    cta: "Connect Jobber",
    busyLabel: "Reading jobs and crew…",
    connectedDetail: "6 open jobs · 5 crew · 90 days of history imported",
    skipNote:
      "Skipping Jobber is allowed. The workbench opens with a reduced view instead of manual job entry.",
    note: "Import runs in the background. The queue publishes once jobs are in, so rows never rearrange under the cursor.",
    recommended: true,
  },
  quickbooks: {
    name: "QuickBooks",
    blurb:
      "QuickBooks holds purchases and receives approved job costs back as one explicit batch you send.",
    permission: "We read purchases, and we only add job costs you approve.",
    cta: "Connect QuickBooks",
    busyLabel: "Reading 90 days of purchases…",
    connectedDetail: "142 purchases found · 90 days · cost rates available",
    skipNote:
      "Skipping QuickBooks is allowed. Field receipts still land in the queue — card purchases wait until you connect.",
    note: "Nothing is written back automatically. Approved job costs leave as one batch you send at Close the day.",
  },
  whatsapp: {
    name: "WhatsApp",
    blurb:
      "Your crew texts receipts and voice notes to your JobOS number. A pre-filled “Hi” opens the 24-hour window.",
    permission:
      "We only message workers who message your JobOS number first. Nobody gets a cold text.",
    cta: "Connect WhatsApp",
    busyLabel: "Verifying your business number…",
    connectedDetail:
      "Receipts and voice notes from the field land straight in the queue",
    skipNote:
      "Skipping WhatsApp is allowed. Invites fall back to SMS — US SMS starts 10DLC registration on day one.",
    note: "WhatsApp opens with a pre-filled “Hi”; SMS asks for a YES reply. Registration for both starts today and can take days to weeks.",
  },
};

export const DEFAULT_WHATSAPP_NUMBER = "+1 (512) 555-0100";

/* ── Storage keys ──────────────────────────────────────────── */

export const ACCOUNTS_KEY = "jobos.accounts.v1";
export const SESSION_KEY = "jobos.session.v1";
export const onboardingKey = (userId: string) =>
  `jobos.onboarding.v1.${userId}`;

function storageAvailable() {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function readJson<T>(key: string, fallback: T): T {
  if (!storageAvailable()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  if (!storageAvailable()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing can refuse storage; the flow still works for this visit.
  }
}

function removeKey(key: string) {
  if (!storageAvailable()) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/* ── Accounts & session ────────────────────────────────────── */

export function loadAccounts(): StoredAccount[] {
  const raw = readJson<unknown>(ACCOUNTS_KEY, []);
  return Array.isArray(raw) ? (raw as StoredAccount[]) : [];
}

export function saveAccounts(accounts: StoredAccount[]) {
  writeJson(ACCOUNTS_KEY, accounts);
}

export function loadSessionUserId(): string | null {
  if (!storageAvailable()) return null;
  try {
    return window.localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function saveSessionUserId(userId: string | null) {
  if (!storageAvailable()) return;
  try {
    if (userId) {
      window.localStorage.setItem(SESSION_KEY, userId);
    } else {
      window.localStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // Private browsing can refuse storage; the session still works for this visit.
  }
}

/* ── Onboarding ────────────────────────────────────────────── */

export function createDefaultOnboarding(): OnboardingState {
  return {
    step: "company",
    companyName: "",
    employeeCount: null,
    integrations: { jobber: null, quickbooks: null, whatsapp: null },
    invites: [],
    invitesSentAt: null,
    completedAt: null,
  };
}

export function normalizeOnboarding(raw: unknown): OnboardingState {
  const base = createDefaultOnboarding();
  if (!raw || typeof raw !== "object") return base;
  const value = raw as Partial<OnboardingState>;
  const step = ONBOARDING_STEPS.some((s) => s.id === value.step)
    ? (value.step as OnboardingStepId)
    : base.step;
  return {
    step,
    companyName:
      typeof value.companyName === "string"
        ? value.companyName
        : base.companyName,
    employeeCount:
      typeof value.employeeCount === "number"
        ? value.employeeCount
        : base.employeeCount,
    integrations: {
      jobber: value.integrations?.jobber ?? null,
      quickbooks: value.integrations?.quickbooks ?? null,
      whatsapp: value.integrations?.whatsapp ?? null,
    },
    invites: Array.isArray(value.invites) ? value.invites : [],
    invitesSentAt:
      typeof value.invitesSentAt === "string" ? value.invitesSentAt : null,
    completedAt:
      typeof value.completedAt === "string" ? value.completedAt : null,
  };
}

export function loadOnboarding(userId: string): OnboardingState {
  return normalizeOnboarding(readJson<unknown>(onboardingKey(userId), null));
}

export function saveOnboarding(userId: string, state: OnboardingState) {
  writeJson(onboardingKey(userId), state);
}

/* ── Validation ────────────────────────────────────────────── */

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSignUp(input: {
  name: string;
  email: string;
  password: string;
}) {
  const errors: Partial<Record<"name" | "email" | "password", string>> = {};
  if (input.name.trim().length < 2) errors.name = "Enter your full name.";
  if (!EMAIL_PATTERN.test(input.email.trim()))
    errors.email = "Enter a valid work email.";
  if (input.password.length < 8) errors.password = "Use at least 8 characters.";
  return errors;
}

/* ── Password hashing (SHA-256 when Web Crypto is available) ── */

export async function hashPassword(password: string): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const bytes = new TextEncoder().encode(`jobos:v1:${password}`);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // Fall through to the deterministic fallback below.
  }
  let hash = 0;
  for (let i = 0; i < password.length; i += 1) {
    hash = (hash * 31 + password.charCodeAt(i)) | 0;
  }
  return `fallback-${Math.abs(hash).toString(16)}`;
}

/* ── Display helpers ───────────────────────────────────────── */

export function initialsOf(name: string | undefined | null) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "JO";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

export function companyMark(companyName: string | undefined | null) {
  const words = (companyName ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "JO";
  const first = words[0];
  if (words.length > 1 && first.length <= 3 && /^[A-Za-z&]+$/.test(first)) {
    return first.toUpperCase();
  }
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  return words
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

export function stepIndex(step: OnboardingStepId) {
  return ONBOARDING_STEPS.findIndex((s) => s.id === step);
}
