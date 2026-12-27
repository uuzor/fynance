'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Landmark,
  Loader2,
  LogOut,
  MessageCircle,
  Minus,
  Plug,
  RefreshCw,
  SkipForward,
  TriangleAlert,
  UserPlus,
  Users,
} from 'lucide-react'
import {
  ApiError,
  authorizeJobber,
  authorizeQuickBooks,
  completeOnboarding,
  connectWhatsApp,
  getOnboarding,
  inviteWorker,
  saveOnboardingCompany,
  skipOnboardingStep,
  type OnboardingState,
  type OnboardingStepId,
  type OnboardingStepStatus,
} from '@/lib/api'
import { useAuth } from '@/lib/auth-context'
import { cn } from '@/lib/utils'
import { Eyebrow } from '@/components/atoms'

const STEP_ORDER: OnboardingStepId[] = ['company', 'jobber', 'quickbooks', 'whatsapp', 'team']

const STEP_META: Record<
  OnboardingStepId,
  { label: string; title: string; blurb: string; Icon: typeof Building2 }
> = {
  company: {
    label: 'Company',
    title: 'Company details',
    blurb: 'Confirm the name your crew sees and roughly how many people work in the field.',
    Icon: Building2,
  },
  jobber: {
    label: 'Jobber',
    title: 'Connect Jobber',
    blurb: 'Jobs, visits, crew and timesheets stay in Jobber; JobOS reads them to price labour.',
    Icon: Plug,
  },
  quickbooks: {
    label: 'QuickBooks',
    title: 'Connect QuickBooks Online',
    blurb: 'Card purchases arrive as expenses; approved job costs go back as one explicit batch.',
    Icon: Landmark,
  },
  whatsapp: {
    label: 'WhatsApp',
    title: 'Connect WhatsApp',
    blurb: 'Crew can send receipts and job updates over WhatsApp Business.',
    Icon: MessageCircle,
  },
  team: {
    label: 'Team',
    title: 'Add workers',
    blurb: 'Add field crew with a phone number and chosen channel. Each person gets an opt-in invite.',
    Icon: Users,
  },
}

type NoticeTone = 'ok' | 'warn' | 'bad'

function isStep(value: string | null): value is OnboardingStepId {
  return value !== null && (STEP_ORDER as string[]).includes(value)
}

function nextPendingAfter(state: OnboardingState, current: OnboardingStepId): OnboardingStepId | null {
  const index = STEP_ORDER.indexOf(current)
  const ordered = [...STEP_ORDER.slice(index + 1), ...STEP_ORDER.slice(0, index)]
  return ordered.find((step) => state.steps[step] === 'pending') ?? null
}

function statusLabel(status: OnboardingStepStatus): string {
  if (status === 'completed') return 'Done'
  if (status === 'skipped') return 'Skipped'
  return 'To do'
}

function Notice({
  tone,
  children,
  action,
}: {
  tone: NoticeTone
  children: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 rounded-[10px] border px-3 py-2.5 text-sm',
        tone === 'ok' && 'border-mint/40 bg-mint/[0.07] text-chalk',
        tone === 'warn' && 'border-arc/40 bg-arc/[0.07] text-chalk',
        tone === 'bad' && 'border-coral/40 bg-coral/[0.07] text-chalk',
      )}
    >
      {tone === 'ok' ? (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint" aria-hidden />
      ) : tone === 'bad' ? (
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-coral" aria-hidden />
      ) : (
        <Circle className="mt-0.5 size-3.5 shrink-0 text-arc" aria-hidden />
      )}
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  )
}

export function OnboardingView() {
  const router = useRouter()
  const { session, loading: authLoading, refresh, logout, isMock } = useAuth()
  const [state, setState] = useState<OnboardingState | null>(null)
  const [loadingState, setLoadingState] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activeStep, setActiveStep] = useState<OnboardingStepId>('company')
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: NoticeTone; text: string } | null>(null)

  const [companyName, setCompanyName] = useState('')
  const [employeeCount, setEmployeeCount] = useState('')
  const [whatsappNumber, setWhatsappNumber] = useState('')
  const [workerName, setWorkerName] = useState('')
  const [workerPhone, setWorkerPhone] = useState('')
  const [workerChannel, setWorkerChannel] = useState<'sms' | 'whatsapp'>('sms')

  const stepFromQuery = useRef<OnboardingStepId | null>(null)
  const initialised = useRef(false)
  const activeOrgId = session?.activeOrg.id ?? null
  const canEdit = isMock || session?.activeOrg.role === 'owner'

  const load = useCallback(async () => {
    setLoadingState(true)
    setLoadError(null)
    try {
      const next = await getOnboarding()
      setState(next)
      setCompanyName(next.companyName)
      setEmployeeCount(next.employeeCount ? String(next.employeeCount) : '')
      setWhatsappNumber(next.providers.whatsapp.phoneNumber ?? '')
      return next
    } catch (cause) {
      setLoadError(
        cause instanceof ApiError ? cause.message : 'Could not load your setup checklist.',
      )
      return null
    } finally {
      setLoadingState(false)
    }
  }, [])

  useEffect(() => {
    if (authLoading) return
    if (!session) {
      router.replace('/login')
      return
    }
    if (session.onboardingCompleted) router.replace('/app')
  }, [authLoading, router, session])

  useEffect(() => {
    if (authLoading || !session || !activeOrgId) return
    void load()
  }, [activeOrgId, authLoading, load, session])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const requested = params.get('step')
    if (isStep(requested)) {
      stepFromQuery.current = requested
      setActiveStep(requested)
      setReviewing(true)
    }
    const status = params.get('status')
    if (status === 'connected') {
      setNotice({ tone: 'ok', text: 'Provider connected. Your checklist is up to date.' })
    } else if (status === 'denied') {
      setNotice({ tone: 'warn', text: 'Connection was cancelled. You can try again or skip this step.' })
    } else if (status === 'error') {
      setNotice({ tone: 'bad', text: 'Connection failed. Try again or skip this step for now.' })
    }
    if (status) {
      const clean = isStep(requested) ? `/onboarding?step=${requested}` : '/onboarding'
      window.history.replaceState(null, '', clean)
    }
  }, [])

  useEffect(() => {
    if (!state || initialised.current) return
    initialised.current = true
    if (stepFromQuery.current) return
    const firstPending = STEP_ORDER.find((step) => state.steps[step] === 'pending')
    if (firstPending) setActiveStep(firstPending)
  }, [state])

  function chooseStep(step: OnboardingStepId) {
    setActiveStep(step)
    setReviewing(true)
    setActionError(null)
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `/onboarding?step=${step}`)
    }
  }

  function applyStepState(next: OnboardingState, current: OnboardingStepId) {
    setState(next)
    setActionError(null)
    if (next.completed) {
      setReviewing(false)
      return
    }
    const nextStep = nextPendingAfter(next, current)
    if (nextStep) {
      setActiveStep(nextStep)
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `/onboarding?step=${nextStep}`)
      }
    }
  }

  function describeError(cause: unknown, fallback: string): string {
    return cause instanceof ApiError ? cause.message : fallback
  }

  async function handleSaveCompany(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy('company')
    setActionError(null)
    setNotice(null)
    const trimmedName = companyName.trim()
    if (!trimmedName) {
      setActionError('Company name is required.')
      setBusy(null)
      return
    }
    let count: number | null | undefined
    if (employeeCount.trim() === '') {
      count = null
    } else {
      const parsed = Number(employeeCount)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100000) {
        setActionError('Number of employees must be a whole number between 1 and 100000.')
        setBusy(null)
        return
      }
      count = parsed
    }
    try {
      const next = await saveOnboardingCompany({ companyName: trimmedName, employeeCount: count })
      setNotice({ tone: 'ok', text: 'Company details saved.' })
      applyStepState(next, 'company')
    } catch (cause) {
      setActionError(describeError(cause, 'Could not save company details.'))
    } finally {
      setBusy(null)
    }
  }

  async function handleSkip(step: OnboardingStepId) {
    if (busy) return
    setBusy(`skip-${step}`)
    setActionError(null)
    try {
      const next = await skipOnboardingStep(step)
      setNotice({ tone: 'warn', text: `Skipped ${STEP_META[step].label}. You can finish it later from settings.` })
      applyStepState(next, step)
    } catch (cause) {
      setActionError(describeError(cause, 'Could not skip this step.'))
    } finally {
      setBusy(null)
    }
  }

  async function handleConnect(provider: 'jobber' | 'quickbooks') {
    if (busy) return
    setBusy(provider)
    setActionError(null)
    setNotice(null)
    try {
      const returnTo = `/onboarding?step=${provider}`
      const result =
        provider === 'jobber'
          ? await authorizeJobber(returnTo)
          : await authorizeQuickBooks(returnTo)
      window.location.assign(result.url)
    } catch (cause) {
      setActionError(describeError(cause, `Could not start the ${provider} connection.`))
      setBusy(null)
    }
  }

  async function handleConnectWhatsApp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy('whatsapp')
    setActionError(null)
    setNotice(null)
    try {
      const next = await connectWhatsApp(
        whatsappNumber.trim() ? { phoneNumber: whatsappNumber.trim() } : {},
      )
      const phone = next.providers.whatsapp.phoneNumber
      setWhatsappNumber(phone ?? '')
      setNotice({
        tone: 'ok',
        text: phone ? `WhatsApp connected for ${phone}.` : 'WhatsApp connected.',
      })
      applyStepState(next, 'whatsapp')
    } catch (cause) {
      setActionError(describeError(cause, 'Could not connect WhatsApp.'))
    } finally {
      setBusy(null)
    }
  }

  async function handleInviteWorker(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy('team')
    setActionError(null)
    setNotice(null)
    try {
      const result = await inviteWorker({
        name: workerName,
        phone: workerPhone,
        channel: workerChannel,
      })
      const channelLabel = result.worker.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'
      if (result.invite?.delivery === 'sent') {
        setNotice({
          tone: 'ok',
          text: `Added ${result.worker.name} and sent the ${channelLabel} invite.`,
        })
      } else if (result.invite?.delivery === 'logged') {
        setNotice({
          tone: 'warn',
          text: `Added ${result.worker.name}. Invite saved, but ${channelLabel} is not configured on this server yet — you can resend it from Workers once it is.`,
        })
      } else {
        setNotice({
          tone: 'warn',
          text: `Added ${result.worker.name}, but the invite could not be sent: ${
            result.inviteError ?? result.invite?.error ?? 'delivery failed'
          } You can resend it from Workers.`,
        })
      }
      setWorkerName('')
      setWorkerPhone('')
      if (result.invite?.channel) setWorkerChannel(result.invite.channel)
      const next = await getOnboarding()
      setState(next)
      if (next.completed) setReviewing(false)
    } catch (cause) {
      setActionError(describeError(cause, 'Could not add this worker.'))
    } finally {
      setBusy(null)
    }
  }

  async function finishAndEnter() {
    if (busy) return
    setBusy('finish')
    setLoadError(null)
    try {
      await refresh()
      router.replace('/app')
    } catch {
      setLoadError('Could not refresh your session. Try again.')
      setBusy(null)
    }
  }

  async function handleSkipRemaining() {
    if (busy) return
    setBusy('finish')
    setActionError(null)
    try {
      await completeOnboarding()
      await refresh()
      router.replace('/app')
    } catch (cause) {
      setActionError(describeError(cause, 'Could not finish setup right now.'))
      setBusy(null)
    }
  }

  async function handleLogout() {
    try {
      await logout()
    } finally {
      router.replace('/login')
    }
  }

  if (authLoading || (!session && !loadError)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-void text-fog">
        <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
        <span className="text-sm">Loading your workspace…</span>
      </div>
    )
  }

  if (loadError && !state) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-void px-4">
        <div className="surface w-full max-w-[420px] rounded-[16px] p-6 text-center">
          <TriangleAlert className="mx-auto size-5 text-coral" aria-hidden />
          <h1 className="mt-3 text-lg font-medium text-snow">Could not load setup</h1>
          <p className="mt-1 text-sm text-fog">{loadError}</p>
          <div className="mt-4 flex justify-center gap-2">
            <button type="button" onClick={() => void load()} className="btn-bone gap-2 px-4">
              <RefreshCw className="size-3.5" aria-hidden />
              Try again
            </button>
            <button type="button" onClick={() => void handleLogout()} className="btn-ghost px-4">
              Sign out
            </button>
          </div>
        </div>
      </main>
    )
  }

  if (!session) return null

  if (loadingState && !state) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-void text-fog">
        <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
        <span className="text-sm">Loading your setup checklist…</span>
      </div>
    )
  }
  if (!state) return null

  const meta = STEP_META[activeStep]
  const ActiveIcon = meta.Icon
  const activeStatus = state.steps[activeStep]
  const resolvedCount = STEP_ORDER.filter((step) => state.steps[step] !== 'pending').length
  const showSummary = state.completed && !reviewing
  const busyAny = busy !== null

  return (
    <main className="min-h-dvh bg-void text-snow">
      <header className="hair-b flex h-[60px] items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="num flex size-[36px] shrink-0 items-center justify-center rounded-[10px] bg-bone text-2xs font-semibold text-ink">
            {state.companyName.slice(0, 2).toUpperCase()}
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-base font-medium tracking-[-0.02em] text-snow">
              {state.companyName}
            </p>
            <p className="truncate text-2xs text-steel">First-run setup · {session.user.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="btn-quiet h-[36px] gap-2 px-3 text-sm text-fog"
        >
          <LogOut className="size-4" aria-hidden />
          Sign out
        </button>
      </header>

      <div className="mx-auto grid w-full max-w-[1120px] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:py-10">
        <aside className="space-y-4">
          <div>
            <Eyebrow>Getting started</Eyebrow>
            <h1 className="mt-1.5 text-2xl font-medium tracking-[-0.03em] text-snow">
              Set up {state.companyName}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-fog">
              Connect what you use today. Every step can be skipped and picked up later.
            </p>
          </div>

          <div className="surface rounded-[14px] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-chalk">
                {resolvedCount} of {STEP_ORDER.length} steps handled
              </span>
              <span className="num text-2xs text-steel">
                {Math.round((resolvedCount / STEP_ORDER.length) * 100)}%
              </span>
            </div>
            <div className="mt-2.5 h-[6px] overflow-hidden rounded-full bg-soft-3" aria-hidden>
              <div
                className="h-full rounded-full bg-mint transition-[width] duration-300"
                style={{ width: `${(resolvedCount / STEP_ORDER.length) * 100}%` }}
              />
            </div>
          </div>

          <ol className="surface overflow-hidden rounded-[14px]">
            {STEP_ORDER.map((step) => {
              const item = STEP_META[step]
              const status = state.steps[step]
              const active = activeStep === step && (!showSummary || reviewing)
              const Icon = item.Icon
              return (
                <li key={step} className="hair-b last:border-b-0">
                  <button
                    type="button"
                    onClick={() => chooseStep(step)}
                    aria-current={active ? 'step' : undefined}
                    className={cn(
                      'focus-ring relative flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors',
                      active ? 'bg-soft' : 'hover:bg-soft-2',
                    )}
                  >
                    {active ? (
                      <span
                        aria-hidden
                        className="absolute top-1/2 left-0 h-6 w-[3px] -translate-y-1/2 rounded-r bg-signal"
                      />
                    ) : null}
                    <span
                      className={cn(
                        'inline-flex size-[28px] shrink-0 items-center justify-center rounded-[8px]',
                        status === 'completed'
                          ? 'bg-mint/15 text-mint'
                          : status === 'skipped'
                            ? 'bg-soft-3 text-steel'
                            : 'bg-soft-3 text-chalk',
                      )}
                    >
                      <Icon className="size-3.5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-snow">{item.label}</span>
                      <span
                        className={cn(
                          'mt-0.5 block text-2xs',
                          status === 'completed'
                            ? 'text-mint'
                            : status === 'skipped'
                              ? 'text-steel'
                              : 'text-fog',
                        )}
                      >
                        {statusLabel(status)}
                      </span>
                    </span>
                    {status === 'completed' ? (
                      <Check className="size-3.5 shrink-0 text-mint" aria-hidden />
                    ) : status === 'skipped' ? (
                      <SkipForward className="size-3.5 shrink-0 text-steel" aria-hidden />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-steel" aria-hidden />
                    )}
                  </button>
                </li>
              )
            })}
          </ol>

          {!state.completed ? (
            <button
              type="button"
              disabled={busyAny}
              onClick={() => void handleSkipRemaining()}
              className="btn-quiet h-[38px] w-full justify-center gap-2 text-sm text-fog disabled:opacity-60"
            >
              {busy === 'finish' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <SkipForward className="size-4" aria-hidden />
              )}
              Skip setup for now
            </button>
          ) : null}
        </aside>

        <section className="space-y-3">
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          {actionError ? <Notice tone="bad">{actionError}</Notice> : null}
          {!canEdit ? (
            <Notice tone="warn">
              Only an owner can change setup for this workspace. Ask an owner to finish these steps.
            </Notice>
          ) : null}

          {showSummary ? (
            <div className="surface rounded-[16px] p-6">
              <span className="inline-flex size-[40px] items-center justify-center rounded-[12px] bg-mint/15 text-mint">
                <CheckCircle2 className="size-5" aria-hidden />
              </span>
              <h2 className="mt-3 text-xl font-medium tracking-[-0.025em] text-snow">
                Workspace ready
              </h2>
              <p className="mt-1.5 max-w-[560px] text-sm leading-relaxed text-fog">
                You can jump into the workbench now. Anything you skipped can be connected later
                from Connections and Workers.
              </p>
              <ul className="hair-t mt-5 grid gap-2 pt-4 sm:grid-cols-2">
                {STEP_ORDER.map((step) => (
                  <li key={step} className="flex items-center gap-2 text-sm text-chalk">
                    {state.steps[step] === 'completed' ? (
                      <Check className="size-3.5 text-mint" aria-hidden />
                    ) : (
                      <Minus className="size-3.5 text-steel" aria-hidden />
                    )}
                    <span>{STEP_META[step].label}</span>
                    <span className="text-2xs text-steel">· {statusLabel(state.steps[step])}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-6 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAny}
                  onClick={() => void finishAndEnter()}
                  className="btn-bone h-[40px] gap-2 px-4 text-sm disabled:opacity-60"
                >
                  {busy === 'finish' ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <ArrowRight className="size-4" aria-hidden />
                  )}
                  Go to workbench
                </button>
                <button
                  type="button"
                  onClick={() => setReviewing(true)}
                  className="btn-ghost h-[40px] px-4 text-sm"
                >
                  Review setup steps
                </button>
              </div>
            </div>
          ) : (
            <div className="surface rounded-[16px] p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="inline-flex size-[38px] shrink-0 items-center justify-center rounded-[11px] bg-soft-3 text-chalk">
                    <ActiveIcon className="size-4.5" aria-hidden />
                  </span>
                  <div>
                    <Eyebrow>{STEP_META[activeStep].label}</Eyebrow>
                    <h2 className="mt-0.5 text-xl font-medium tracking-[-0.025em] text-snow">
                      {meta.title}
                    </h2>
                  </div>
                </div>
                <span
                  className={cn(
                    'inline-flex h-[24px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-2xs',
                    activeStatus === 'completed'
                      ? 'text-mint'
                      : activeStatus === 'skipped'
                        ? 'text-steel'
                        : 'text-fog',
                  )}
                  style={{
                    boxShadow: `0 0 0 0.5px ${
                      activeStatus === 'completed' ? 'var(--mint-ring)' : 'var(--line-strong)'
                    }`,
                  }}
                >
                  {activeStatus === 'completed' ? (
                    <span className="size-[7px] rounded-full bg-mint" aria-hidden />
                  ) : null}
                  {statusLabel(activeStatus)}
                </span>
              </div>

              <p className="mt-3 max-w-[640px] text-sm leading-relaxed text-fog">{meta.blurb}</p>

              <div className="mt-5">
                {activeStep === 'company' ? (
                  <form onSubmit={(event) => void handleSaveCompany(event)} className="space-y-4">
                    <label className="block text-2xs text-fog">
                      Company name
                      <input
                        type="text"
                        required
                        maxLength={120}
                        disabled={!canEdit || busyAny}
                        value={companyName}
                        onChange={(event) => setCompanyName(event.target.value)}
                        className="mt-1.5 block h-[40px] w-full max-w-[460px] rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
                      />
                    </label>
                    <label className="block text-2xs text-fog">
                      Number of employees
                      <input
                        type="number"
                        min={1}
                        max={100000}
                        step={1}
                        inputMode="numeric"
                        disabled={!canEdit || busyAny}
                        value={employeeCount}
                        onChange={(event) => setEmployeeCount(event.target.value)}
                        placeholder="e.g. 12"
                        className="num mt-1.5 block h-[40px] w-full max-w-[220px] rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
                      />
                      <span className="mt-1.5 block text-2xs leading-relaxed text-steel">
                        A rough headcount is fine — it helps size the crew roster and reminders.
                      </span>
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="submit"
                        disabled={!canEdit || busyAny}
                        className="btn-bone h-[40px] gap-2 px-4 text-sm disabled:opacity-60"
                      >
                        {busy === 'company' ? (
                          <Loader2 className="size-4 animate-spin" aria-hidden />
                        ) : (
                          <ArrowRight className="size-4" aria-hidden />
                        )}
                        Save and continue
                      </button>
                      {activeStatus === 'pending' ? (
                        <button
                          type="button"
                          disabled={!canEdit || busyAny}
                          onClick={() => void handleSkip('company')}
                          className="btn-ghost h-[40px] px-4 text-sm disabled:opacity-60"
                        >
                          Skip for now
                        </button>
                      ) : null}
                    </div>
                  </form>
                ) : null}

                {activeStep === 'jobber' || activeStep === 'quickbooks' ? (
                  <ProviderStep
                    provider={activeStep}
                    state={state}
                    status={activeStatus}
                    canEdit={canEdit}
                    busy={busy}
                    onConnect={() => void handleConnect(activeStep)}
                    onSkip={() => void handleSkip(activeStep)}
                  />
                ) : null}

                {activeStep === 'whatsapp' ? (
                  <div className="space-y-4">
                    {state.providers.whatsapp.configured ? (
                      <Notice tone="ok">
                        WhatsApp Business is configured on this server and ready to connect.
                      </Notice>
                    ) : (
                      <Notice tone="warn">
                        This server does not have WhatsApp Business credentials yet. Add
                        <code className="mx-1 rounded bg-soft-3 px-1 py-0.5 text-2xs">WHATSAPP_TOKEN</code>,
                        <code className="mx-1 rounded bg-soft-3 px-1 py-0.5 text-2xs">WHATSAPP_PHONE_NUMBER_ID</code>
                        and
                        <code className="mx-1 rounded bg-soft-3 px-1 py-0.5 text-2xs">WHATSAPP_APP_SECRET</code>
                        to the API environment, then reconnect. You can skip WhatsApp and use SMS or
                        add it later.
                      </Notice>
                    )}
                    <form onSubmit={(event) => void handleConnectWhatsApp(event)} className="space-y-4">
                      <label className="block text-2xs text-fog">
                        Business WhatsApp number (optional)
                        <input
                          type="tel"
                          autoComplete="tel"
                          disabled={!canEdit || busyAny || !state.providers.whatsapp.configured}
                          value={whatsappNumber}
                          onChange={(event) => setWhatsappNumber(event.target.value)}
                          placeholder="+1 512 555 0100"
                          className="num mt-1.5 block h-[40px] w-full max-w-[260px] rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
                        />
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={
                            !canEdit ||
                            busyAny ||
                            !state.providers.whatsapp.configured
                          }
                          className="btn-bone h-[40px] gap-2 px-4 text-sm disabled:opacity-60"
                        >
                          {busy === 'whatsapp' ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                          ) : (
                            <MessageCircle className="size-4" aria-hidden />
                          )}
                          {activeStatus === 'completed' ? 'Save WhatsApp number' : 'Connect WhatsApp'}
                        </button>
                        {activeStatus !== 'completed' ? (
                          <button
                            type="button"
                            disabled={!canEdit || busyAny}
                            onClick={() => void handleSkip('whatsapp')}
                            className="btn-ghost h-[40px] px-4 text-sm disabled:opacity-60"
                          >
                            Skip for now
                          </button>
                        ) : null}
                      </div>
                    </form>
                  </div>
                ) : null}

                {activeStep === 'team' ? (
                  <div className="space-y-4">
                    {state.workerCount > 0 ? (
                      <Notice tone="ok">
                        {state.workerCount} {state.workerCount === 1 ? 'worker is' : 'workers are'} on
                        the roster. You can add more now or invite the rest from Workers.
                      </Notice>
                    ) : null}
                    <form onSubmit={(event) => void handleInviteWorker(event)} className="surface rounded-[12px] bg-soft-2 p-4">
                      <div className="flex items-center gap-2">
                        <UserPlus className="size-4 text-fog" aria-hidden />
                        <h3 className="text-sm font-medium text-snow">Add a field worker</h3>
                      </div>
                      <p className="mt-1 text-2xs leading-relaxed text-fog">
                        They get a text or WhatsApp message asking them to reply YES to opt in. You
                        can resend the invite from Workers later.
                      </p>
                      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                        <label className="block text-2xs text-fog">
                          Full name
                          <input
                            type="text"
                            required
                            maxLength={120}
                            disabled={!canEdit || busyAny}
                            value={workerName}
                            onChange={(event) => setWorkerName(event.target.value)}
                            placeholder="Hank Morales"
                            className="mt-1.5 block h-[40px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
                          />
                        </label>
                        <label className="block text-2xs text-fog">
                          Mobile number
                          <input
                            type="tel"
                            required
                            autoComplete="off"
                            disabled={!canEdit || busyAny}
                            value={workerPhone}
                            onChange={(event) => setWorkerPhone(event.target.value)}
                            placeholder="(512) 555-0126"
                            className="num mt-1.5 block h-[40px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
                          />
                        </label>
                      </div>
                      <fieldset className="mt-3.5">
                        <legend className="text-2xs text-fog">Preferred channel</legend>
                        <div className="mt-1.5 inline-flex rounded-[10px] border border-line-strong bg-soft p-0.5">
                          {(['sms', 'whatsapp'] as const).map((channel) => (
                            <button
                              key={channel}
                              type="button"
                              disabled={!canEdit || busyAny}
                              aria-pressed={workerChannel === channel}
                              onClick={() => setWorkerChannel(channel)}
                              className={cn(
                                'focus-ring h-[32px] rounded-[8px] px-3 text-2xs transition-colors disabled:opacity-60',
                                workerChannel === channel
                                  ? 'bg-bone text-ink'
                                  : 'text-fog hover:text-snow',
                              )}
                            >
                              {channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}
                            </button>
                          ))}
                        </div>
                      </fieldset>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={!canEdit || busyAny}
                          className="btn-bone h-[40px] gap-2 px-4 text-sm disabled:opacity-60"
                        >
                          {busy === 'team' ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                          ) : (
                            <UserPlus className="size-4" aria-hidden />
                          )}
                          Add and send invite
                        </button>
                        {activeStatus === 'pending' ? (
                          <button
                            type="button"
                            disabled={!canEdit || busyAny}
                            onClick={() => void handleSkip('team')}
                            className="btn-ghost h-[40px] px-4 text-sm disabled:opacity-60"
                          >
                            I&apos;ll invite the crew later
                          </button>
                        ) : null}
                      </div>
                    </form>
                  </div>
                ) : null}
              </div>

              {activeStatus === 'completed' && activeStep !== 'company' && activeStep !== 'whatsapp' && activeStep !== 'team' ? (
                <div className="hair-t mt-6 flex flex-wrap items-center justify-between gap-2 pt-4">
                  <p className="text-2xs text-steel">Connected and ready. You can change this later from Connections.</p>
                  <button
                    type="button"
                    onClick={() => {
                      const next = nextPendingAfter(state, activeStep)
                      if (next) chooseStep(next)
                      else {
                        setReviewing(false)
                        if (typeof window !== 'undefined') window.history.replaceState(null, '', '/onboarding')
                      }
                    }}
                    className="btn-bone h-[36px] gap-2 px-3.5 text-sm"
                  >
                    Continue
                    <ArrowRight className="size-3.5" aria-hidden />
                  </button>
                </div>
              ) : null}

              {state.completed ? (
                <div className="hair-t mt-6 flex flex-wrap items-center justify-between gap-2 pt-4">
                  <p className="text-2xs text-steel">Every step is handled. Jump into the workbench when ready.</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAny}
                      onClick={() => void finishAndEnter()}
                      className="btn-bone h-[36px] gap-2 px-3.5 text-sm disabled:opacity-60"
                    >
                      {busy === 'finish' ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : (
                        <ArrowRight className="size-3.5" aria-hidden />
                      )}
                      Go to workbench
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReviewing(false)
                        if (typeof window !== 'undefined') window.history.replaceState(null, '', '/onboarding')
                      }}
                      className="btn-ghost h-[36px] px-3.5 text-sm"
                    >
                      Back to summary
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}

function ProviderStep({
  provider,
  state,
  status,
  canEdit,
  busy,
  onConnect,
  onSkip,
}: {
  provider: 'jobber' | 'quickbooks'
  state: OnboardingState
  status: OnboardingStepStatus
  canEdit: boolean
  busy: string | null
  onConnect: () => void
  onSkip: () => void
}) {
  const info = state.providers[provider]
  const label = provider === 'jobber' ? 'Jobber' : 'QuickBooks Online'
  const envHint =
    provider === 'jobber'
      ? 'JOBBER_CLIENT_ID and JOBBER_CLIENT_SECRET'
      : 'QBO_CLIENT_ID and QBO_CLIENT_SECRET'

  return (
    <div className="space-y-4">
      {info.connected ? (
        <Notice tone="ok">
          Connected{info.displayName ? ` to ${info.displayName}` : ''}.{' '}
          {info.lastSyncedAt ? 'Your first sync can run from Connections.' : 'Data will start syncing shortly.'}
        </Notice>
      ) : info.configured ? (
        <Notice tone="warn">
          You will be sent to {label} to approve read access. JobOS never changes your schedule and
          only writes QuickBooks costs you explicitly approve.
        </Notice>
      ) : (
        <Notice tone="warn">
          {label} is not configured on this server yet. Ask your administrator to set{' '}
          <code className="rounded bg-soft-3 px-1 py-0.5 text-2xs">{envHint}</code> in the API
          environment, then come back and connect. You can skip this step for now.
        </Notice>
      )}

      {status === 'skipped' && !info.connected ? (
        <p className="text-2xs text-steel">
          Skipped earlier — connect whenever you are ready.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canEdit || busy !== null || !info.configured}
          onClick={onConnect}
          className="btn-bone h-[40px] gap-2 px-4 text-sm disabled:opacity-60"
        >
          {busy === provider ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Plug className="size-4" aria-hidden />
          )}
          {info.connected ? `Reconnect ${label}` : `Connect ${label}`}
        </button>
        {status !== 'completed' ? (
          <button
            type="button"
            disabled={!canEdit || busy !== null}
            onClick={onSkip}
            className="btn-ghost h-[40px] px-4 text-sm disabled:opacity-60"
          >
            Skip for now
          </button>
        ) : null}
      </div>
    </div>
  )
}
