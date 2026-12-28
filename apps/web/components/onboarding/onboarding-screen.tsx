'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowRight, Building2, LogOut, Minus, Plus } from 'lucide-react'
import { BrandMark } from '@/components/brand'
import { useAuth } from '@/components/auth/auth-provider'
import { RequireIncompleteOnboarding } from '@/components/auth/guards'
import { TextField } from '@/components/auth/field'
import {
  ONBOARDING_STEPS,
  createDefaultOnboarding,
  stepIndex,
  type IntegrationKey,
  type IntegrationRecord,
  type Invite,
  type OnboardingStepId,
} from '@/lib/account'
import { InviteStep } from './invite-step'
import { ProviderStep } from './provider-step'
import { CenteredStep, SplitStep } from './step-layout'

const STEP_COPY: Record<OnboardingStepId, { title: string; description: string }> = {
  company: {
    title: 'What’s your company called?',
    description: 'This is what your team sees. You can change it later.',
  },
  'team-size': {
    title: 'How many people work with you?',
    description: 'Include the office and the crew.',
  },
  jobber: {
    title: 'Connect Jobber',
    description: 'Jobs and crew live in Jobber.',
  },
  quickbooks: {
    title: 'Connect QuickBooks',
    description: 'Purchases and cost rates live in QuickBooks.',
  },
  whatsapp: {
    title: 'Connect WhatsApp',
    description: 'Your crew texts receipts and voice notes here.',
  },
  team: {
    title: 'Invite your crew',
    description: 'Add the people who’ll send receipts.',
  },
}

const STEP_IMAGE: Record<IntegrationKey, { src: string; alt: string }> = {
  jobber: {
    src: '/onboarding/jobber.png',
    alt: 'A service van with its rear doors open showing neatly packed toolboxes at dusk',
  },
  quickbooks: {
    src: '/onboarding/quickbooks.png',
    alt: 'A laptop showing a spreadsheet next to invoices and a coffee mug on a wooden desk',
  },
  whatsapp: {
    src: '/onboarding/whatsapp.png',
    alt: 'A worker holding a phone to photograph a paper receipt on a workbench',
  },
}

const TOTAL = ONBOARDING_STEPS.length

function isProviderStep(step: OnboardingStepId): step is IntegrationKey {
  return step === 'jobber' || step === 'quickbooks' || step === 'whatsapp'
}

function newInviteId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `invite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function StepHeading({
  index,
  title,
  description,
  headingRef,
}: {
  index: number
  title: string
  description: string
  headingRef: RefObject<HTMLHeadingElement | null>
}) {
  return (
    <div>
      <p className="eyebrow">
        Step {index + 1} of {TOTAL}
      </p>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="mt-2.5 font-display text-[28px] leading-[1.15] font-normal tracking-[-0.03em] text-balance text-snow outline-none sm:text-[34px]"
      >
        {title}
      </h1>
      <p className="mx-auto mt-2.5 max-w-[32ch] text-sm leading-relaxed text-fog sm:text-base">{description}</p>
    </div>
  )
}

export function OnboardingScreen() {
  return (
    <RequireIncompleteOnboarding>
      <OnboardingFlow />
    </RequireIncompleteOnboarding>
  )
}

function OnboardingFlow() {
  const { onboarding, updateOnboarding, completeOnboarding, signOut } = useAuth()
  const router = useRouter()
  const state = onboarding ?? createDefaultOnboarding()
  const currentIndex = Math.max(0, stepIndex(state.step))
  const copy = STEP_COPY[state.step]
  const invitesSent = Boolean(state.invitesSentAt)
  const [errors, setErrors] = useState<{ companyName?: string; employeeCount?: string }>({})

  const headingRef = useRef<HTMLHeadingElement>(null)
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    window.scrollTo({ top: 0 })
    headingRef.current?.focus({ preventScroll: true })
  }, [state.step])

  function goBack() {
    const previous = ONBOARDING_STEPS[currentIndex - 1]
    if (previous) updateOnboarding({ step: previous.id })
  }

  function goNext() {
    const next = ONBOARDING_STEPS[currentIndex + 1]
    if (next) updateOnboarding({ step: next.id })
  }

  function advanceFrom(step: OnboardingStepId) {
    const next = ONBOARDING_STEPS[stepIndex(step) + 1]
    if (next) updateOnboarding({ step: next.id })
  }

  function submitCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state.companyName.trim().length < 2) {
      setErrors({ companyName: 'Enter your company name.' })
      return
    }
    setErrors({})
    goNext()
  }

  function submitTeamSize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state.employeeCount == null || state.employeeCount < 1) {
      setErrors({ employeeCount: 'Enter how many people work here.' })
      return
    }
    setErrors({})
    goNext()
  }

  function finishSetup() {
    if (state.companyName.trim().length < 2) {
      setErrors({ companyName: 'Enter your company name.' })
      updateOnboarding({ step: 'company' })
      return
    }
    if (state.employeeCount == null || state.employeeCount < 1) {
      setErrors({ employeeCount: 'Enter how many people work here.' })
      updateOnboarding({ step: 'team-size' })
      return
    }
    completeOnboarding()
    router.push('/app')
  }

  function sendInvites() {
    updateOnboarding({ invitesSentAt: new Date().toISOString() })
    finishSetup()
  }

  function handleIntegration(key: IntegrationKey, record: IntegrationRecord | null) {
    updateOnboarding((prev) => ({ ...prev, integrations: { ...prev.integrations, [key]: record } }))
  }

  const addInvite = useCallback(
    (person: Omit<Invite, 'id'>) => {
      updateOnboarding((prev) => ({
        ...prev,
        invites: [...prev.invites, { ...person, id: newInviteId() }],
      }))
    },
    [updateOnboarding],
  )

  const addInvites = useCallback(
    (people: Omit<Invite, 'id'>[]) => {
      updateOnboarding((prev) => ({
        ...prev,
        invites: [...prev.invites, ...people.map((person) => ({ ...person, id: newInviteId() }))],
      }))
    },
    [updateOnboarding],
  )

  const removeInvite = useCallback(
    (id: string) => {
      updateOnboarding((prev) => ({ ...prev, invites: prev.invites.filter((invite) => invite.id !== id) }))
    },
    [updateOnboarding],
  )

  function handleSignOut() {
    signOut()
    router.replace('/login')
  }

  function setCount(value: number | null) {
    updateOnboarding({ employeeCount: value })
    if (errors.employeeCount) setErrors((prev) => ({ ...prev, employeeCount: undefined }))
  }

  const heading = (
    <StepHeading index={currentIndex} title={copy.title} description={copy.description} headingRef={headingRef} />
  )

  let stepContent: ReactNode
  if (state.step === 'company') {
    stepContent = (
      <CenteredStep>
        {heading}
        <form onSubmit={submitCompany} noValidate className="mt-6 flex flex-col gap-3 text-left">
          <TextField
            id="onboarding-company"
            label="Company name"
            placeholder="G&M Outdoor"
            autoComplete="organization"
            icon={Building2}
            value={state.companyName}
            onChange={(event) => {
              updateOnboarding({ companyName: event.target.value })
              if (errors.companyName) setErrors((prev) => ({ ...prev, companyName: undefined }))
            }}
            error={errors.companyName}
          />
          <button type="submit" className="btn-bone h-[46px] px-5 text-sm font-medium">
            Continue
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </form>
      </CenteredStep>
    )
  } else if (state.step === 'team-size') {
    stepContent = (
      <CenteredStep>
        {heading}
        <form onSubmit={submitTeamSize} noValidate className="mt-6 flex flex-col items-center gap-3">
          <div className="hair flex items-center gap-3 rounded-[16px] bg-soft-2 p-3">
            <button
              type="button"
              aria-label="One fewer employee"
              onClick={() => setCount(Math.max(1, (state.employeeCount ?? 2) - 1))}
              className="focus-ring hair flex size-[44px] items-center justify-center rounded-[12px] bg-graphite text-chalk transition-colors hover:bg-soft-3"
            >
              <Minus className="size-[18px]" aria-hidden />
            </button>
            <label htmlFor="onboarding-employees" className="sr-only">
              Amount of employees
            </label>
            <input
              id="onboarding-employees"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              placeholder="0"
              value={state.employeeCount ?? ''}
              onChange={(event) => {
                const digits = event.target.value.replace(/[^0-9]/g, '').slice(0, 4)
                setCount(digits === '' ? null : Math.min(999, Number(digits)))
              }}
              aria-invalid={errors.employeeCount ? true : undefined}
              aria-describedby={errors.employeeCount ? 'onboarding-employees-error' : undefined}
              className="num h-[54px] w-[104px] rounded-[12px] bg-graphite text-center text-[28px] text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none transition-shadow placeholder:text-steel focus:shadow-[inset_0_0_0_1px_var(--ring-blue)] aria-invalid:shadow-[inset_0_0_0_1px_var(--coral)]"
            />
            <button
              type="button"
              aria-label="One more employee"
              onClick={() => setCount(Math.min(999, (state.employeeCount ?? 0) + 1))}
              className="focus-ring hair flex size-[44px] items-center justify-center rounded-[12px] bg-graphite text-chalk transition-colors hover:bg-soft-3"
            >
              <Plus className="size-[18px]" aria-hidden />
            </button>
          </div>
          {errors.employeeCount ? (
            <p id="onboarding-employees-error" role="alert" className="text-2xs text-coral">
              {errors.employeeCount}
            </p>
          ) : null}
          <button type="submit" className="btn-bone mt-1 h-[46px] w-full max-w-[260px] px-5 text-sm font-medium">
            Continue
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </form>
      </CenteredStep>
    )
  } else if (isProviderStep(state.step)) {
    const key = state.step
    const image = STEP_IMAGE[key]
    stepContent = (
      <SplitStep image={image.src} imageAlt={image.alt}>
        {heading}
        <ProviderStep
          providerKey={key}
          record={state.integrations[key]}
          onUpdate={(record) => handleIntegration(key, record)}
          onSkip={() => {
            handleIntegration(key, { status: 'skipped', at: new Date().toISOString() })
            advanceFrom(key)
          }}
          onContinue={() => advanceFrom(key)}
        />
      </SplitStep>
    )
  } else {
    const inviteAction = invitesSent
      ? { label: 'Go to dashboard', onClick: finishSetup }
      : state.invites.length > 0
        ? {
            label: `Send ${state.invites.length} ${state.invites.length === 1 ? 'invite' : 'invites'}`,
            onClick: sendInvites,
          }
        : { label: 'Go to dashboard', onClick: finishSetup }
    stepContent = (
      <CenteredStep wide>
        {heading}
        <InviteStep
          invites={state.invites}
          jobberConnected={state.integrations.jobber?.status === 'connected'}
          onAdd={addInvite}
          onAddMany={addInvites}
          onRemove={removeInvite}
        />
        <div className="mt-5 flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={inviteAction.onClick}
            className="btn-bone h-[46px] w-full max-w-[260px] px-5 text-sm font-medium"
          >
            {inviteAction.label}
            <ArrowRight className="size-4" aria-hidden />
          </button>
          {state.invites.length > 0 && !invitesSent ? (
            <button type="button" onClick={finishSetup} className="btn-quiet h-[36px] px-3 text-sm text-steel">
              Skip invites
            </button>
          ) : null}
        </div>
      </CenteredStep>
    )
  }

  return (
    <div className="paper-sheet flex min-h-dvh flex-col bg-void">
      <header className="hair-b flex h-[56px] shrink-0 items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <BrandMark subtitle="" />
          {currentIndex > 0 ? (
            <button type="button" onClick={goBack} className="btn-quiet ml-1 h-[36px] gap-1.5 px-2.5 text-sm">
              <ArrowLeft className="size-4" aria-hidden />
              Back
            </button>
          ) : null}
        </div>
        <button type="button" onClick={handleSignOut} className="btn-quiet h-[38px] shrink-0 gap-1.5 px-2.5 text-sm">
          <LogOut className="size-4" aria-hidden />
          <span className="hidden sm:inline">Sign out</span>
          <span className="sr-only sm:hidden">Sign out</span>
        </button>
      </header>

      <main className="flex flex-1 flex-col">{stepContent}</main>
    </div>
  )
}
