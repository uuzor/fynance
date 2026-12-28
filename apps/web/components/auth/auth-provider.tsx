"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  authorizeJobber,
  authorizeQuickBooks,
  completeOnboarding as completeOnboardingRequest,
  connectOnboardingWhatsApp,
  getAuthSession,
  getOnboarding,
  inviteWorker,
  login as loginRequest,
  logout as logoutRequest,
  saveOnboardingCompany,
  signup as signupRequest,
  skipOnboardingStep,
  type ApiOnboardingState,
  type AuthSession,
} from "@/lib/api";
import {
  createDefaultOnboarding,
  type Account,
  type IntegrationKey,
  type IntegrationRecord,
  type OnboardingState,
  type OnboardingStepId,
} from "@/lib/account";

export type SignUpResult =
  | { ok: true }
  | { ok: false; field: "name" | "email" | "password" | "form"; error: string };

export type SignInResult =
  { ok: true; onboardingComplete: boolean } | { ok: false; error: string };

interface AuthContextValue {
  ready: boolean;
  user: Account | null;
  onboarding: OnboardingState | null;
  signUp: (input: {
    name: string;
    email: string;
    password: string;
  }) => Promise<SignUpResult>;
  signIn: (input: { email: string; password: string }) => Promise<SignInResult>;
  signOut: () => void;
  updateOnboarding: (
    patch:
      Partial<OnboardingState> | ((prev: OnboardingState) => OnboardingState),
  ) => void;
  completeOnboarding: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toAccount(session: AuthSession): Account {
  return {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    createdAt: session.user.createdAt ?? new Date().toISOString(),
    role: session.activeOrg.role,
  };
}

function integrationRecord(
  status: "pending" | "completed" | "skipped",
  detail?: string | null,
  number?: string | null,
): IntegrationRecord | null {
  if (status === "pending") return null;
  return {
    status: status === "completed" ? "connected" : "skipped",
    detail: detail ?? undefined,
    number: number ?? undefined,
    at: new Date().toISOString(),
  };
}

function firstPendingStep(remote: ApiOnboardingState): OnboardingStepId {
  if (remote.steps.company === "pending") return "company";
  if (remote.employeeCount == null) return "team-size";
  if (remote.steps.jobber === "pending") return "jobber";
  if (remote.steps.quickbooks === "pending") return "quickbooks";
  if (remote.steps.whatsapp === "pending") return "whatsapp";
  return "team";
}

function fromRemote(remote: ApiOnboardingState): OnboardingState {
  return {
    step: firstPendingStep(remote),
    companyName: remote.companyName,
    employeeCount: remote.employeeCount,
    integrations: {
      jobber: integrationRecord(
        remote.steps.jobber,
        remote.providers.jobber.displayName,
      ),
      quickbooks: integrationRecord(
        remote.steps.quickbooks,
        remote.providers.quickbooks.displayName,
      ),
      whatsapp: integrationRecord(
        remote.steps.whatsapp,
        null,
        remote.providers.whatsapp.phoneNumber,
      ),
    },
    invites: [],
    invitesSentAt: remote.workerCount > 0 ? new Date().toISOString() : null,
    completedAt:
      remote.completedAt ??
      (remote.completed ? new Date().toISOString() : null),
  };
}

function withCompanyFallback(
  state: OnboardingState,
  session: AuthSession,
): OnboardingState {
  return state.companyName
    ? state
    : { ...state, companyName: session.activeOrg.name };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<Account | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const onboardingRef = useRef<OnboardingState | null>(null);
  const companyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCompany = useRef<{
    companyName?: string;
    employeeCount?: number | null;
  }>({});
  const invitedIds = useRef(new Set<string>());

  const setOnboardingState = useCallback((next: OnboardingState | null) => {
    onboardingRef.current = next;
    setOnboarding(next);
  }, []);

  const hydrate = useCallback(
    async (session: AuthSession): Promise<OnboardingState | null> => {
      try {
        const remote = await getOnboarding();
        const mapped = withCompanyFallback(fromRemote(remote), session);
        setOnboardingState(mapped);
        return mapped;
      } catch {
        const fallback = withCompanyFallback(
          createDefaultOnboarding(),
          session,
        );
        setOnboardingState(fallback);
        return fallback;
      }
    },
    [setOnboardingState],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const session = await getAuthSession();
        if (cancelled) return;
        setUser(toAccount(session));
        await hydrate(session);
      } catch {
        if (!cancelled) {
          setUser(null);
          setOnboardingState(null);
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
      if (companyTimer.current) clearTimeout(companyTimer.current);
    };
  }, [hydrate, setOnboardingState]);

  const flushCompany = useCallback(() => {
    const body = pendingCompany.current;
    pendingCompany.current = {};
    const companyName = body.companyName?.trim();
    const payload: { companyName?: string; employeeCount?: number | null } = {};
    if (companyName && companyName.length >= 2)
      payload.companyName = companyName;
    if (typeof body.employeeCount === "number" && body.employeeCount >= 1) {
      payload.employeeCount = body.employeeCount;
    }
    if (
      payload.companyName === undefined &&
      payload.employeeCount === undefined
    )
      return;
    void saveOnboardingCompany(payload).catch(() => undefined);
  }, []);

  const queueCompanySave = useCallback(
    (state: OnboardingState) => {
      pendingCompany.current = {
        ...pendingCompany.current,
        companyName: state.companyName,
        employeeCount: state.employeeCount,
      };
      if (companyTimer.current) clearTimeout(companyTimer.current);
      companyTimer.current = setTimeout(flushCompany, 450);
    },
    [flushCompany],
  );

  const persistIntegration = useCallback(
    (key: IntegrationKey, record: IntegrationRecord) => {
      if (record.status === "skipped") {
        void skipOnboardingStep(key).catch(() => undefined);
        return;
      }
      if (key === "whatsapp") {
        if (record.number) {
          void connectOnboardingWhatsApp(record.number).catch(() =>
            skipOnboardingStep("whatsapp").catch(() => undefined),
          );
        } else {
          void skipOnboardingStep("whatsapp").catch(() => undefined);
        }
        return;
      }
      const authorize =
        key === "jobber" ? authorizeJobber : authorizeQuickBooks;
      void authorize(`/onboarding?step=${key}`)
        .then(({ url }) => {
          window.location.assign(url);
        })
        .catch(() => skipOnboardingStep(key).catch(() => undefined));
    },
    [],
  );

  const persistInvites = useCallback((added: OnboardingState["invites"]) => {
    for (const invite of added) {
      if (invitedIds.current.has(invite.id)) continue;
      invitedIds.current.add(invite.id);
      void inviteWorker({
        name: invite.name,
        phone: invite.phone,
        channel: invite.channel,
      }).catch(() => undefined);
    }
  }, []);

  const updateOnboarding = useCallback<AuthContextValue["updateOnboarding"]>(
    (patch) => {
      const prev = onboardingRef.current;
      if (!prev) return;
      const next =
        typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
      if (next === prev) return;

      setOnboardingState(next);

      if (
        next.companyName !== prev.companyName ||
        next.employeeCount !== prev.employeeCount
      ) {
        queueCompanySave(next);
      }

      for (const key of [
        "jobber",
        "quickbooks",
        "whatsapp",
      ] as IntegrationKey[]) {
        const before = prev.integrations[key];
        const after = next.integrations[key];
        if (!after) continue;
        if (before?.status === after.status && before.at === after.at) continue;
        persistIntegration(key, after);
      }

      const knownInvites = new Set(prev.invites.map((invite) => invite.id));
      const addedInvites = next.invites.filter(
        (invite) => !knownInvites.has(invite.id),
      );
      if (addedInvites.length > 0) persistInvites(addedInvites);
    },
    [persistIntegration, persistInvites, queueCompanySave, setOnboardingState],
  );

  const signIn = useCallback(
    async (input: {
      email: string;
      password: string;
    }): Promise<SignInResult> => {
      try {
        const session = await loginRequest(input.email, input.password);
        setUser(toAccount(session));
        const mapped = await hydrate(session);
        return {
          ok: true,
          onboardingComplete:
            session.onboardingCompleted || Boolean(mapped?.completedAt),
        };
      } catch (cause) {
        return {
          ok: false,
          error:
            cause instanceof ApiError
              ? cause.message
              : "Could not sign in. Check your connection and try again.",
        };
      }
    },
    [hydrate],
  );

  const signUp = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
    }): Promise<SignUpResult> => {
      try {
        const session = await signupRequest(input);
        setUser(toAccount(session));
        await hydrate(session);
        return { ok: true };
      } catch (cause) {
        if (!(cause instanceof ApiError)) {
          return {
            ok: false,
            field: "form",
            error: "Could not create your account.",
          };
        }
        const message = cause.message;
        const lower = message.toLowerCase();
        const field: "name" | "email" | "password" | "form" = lower.includes(
          "email",
        )
          ? "email"
          : lower.includes("password")
            ? "password"
            : lower.includes("name")
              ? "name"
              : "form";
        return { ok: false, field, error: message };
      }
    },
    [hydrate],
  );

  const signOut = useCallback(() => {
    if (companyTimer.current) clearTimeout(companyTimer.current);
    pendingCompany.current = {};
    invitedIds.current.clear();
    void logoutRequest().catch(() => undefined);
    setUser(null);
    setOnboardingState(null);
  }, [setOnboardingState]);

  const completeOnboarding = useCallback(() => {
    const prev = onboardingRef.current;
    if (!prev) return;
    const next = {
      ...prev,
      completedAt: prev.completedAt ?? new Date().toISOString(),
    };
    setOnboardingState(next);
    if (companyTimer.current) clearTimeout(companyTimer.current);
    flushCompany();
    void completeOnboardingRequest().catch(() => undefined);
  }, [flushCompany, setOnboardingState]);

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      user,
      onboarding,
      signUp,
      signIn,
      signOut,
      updateOnboarding,
      completeOnboarding,
    }),
    [
      ready,
      user,
      onboarding,
      signUp,
      signIn,
      signOut,
      updateOnboarding,
      completeOnboarding,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
