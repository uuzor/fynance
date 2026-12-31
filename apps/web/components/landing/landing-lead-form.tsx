'use client'

import { useState, type FormEvent } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { ApiError, submitLandingLead } from '@/lib/api'
import { TextField } from '@/components/auth/field'

const TRADES = ['Landscaping', 'Lawn care', 'HVAC', 'Plumbing', 'Electrical', 'Roofing', 'Other']

const fieldClass =
  'h-[46px] w-full rounded-[11px] bg-void px-3.5 text-sm text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none transition-shadow placeholder:text-steel hover:shadow-[inset_0_0_0_0.5px_var(--line-bold)] focus:shadow-[inset_0_0_0_1px_var(--ring-blue)]'

function tracking() {
  if (typeof window === 'undefined') return {}
  const params = new URLSearchParams(window.location.search)
  const value = (key: string) => params.get(key)?.trim() || undefined
  return {
    landingPath: window.location.pathname,
    referrer: document.referrer || undefined,
    utmSource: value('utm_source'),
    utmMedium: value('utm_medium'),
    utmCampaign: value('utm_campaign'),
    utmContent: value('utm_content'),
    utmTerm: value('utm_term'),
  }
}

export function LandingLeadForm() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setPending(true)
    const form = new FormData(event.currentTarget)
    const text = (key: string) => {
      const value = form.get(key)
      return typeof value === 'string' ? value.trim() : ''
    }
    try {
      await submitLandingLead({
        name: text('name'),
        email: text('email'),
        company: text('company') || undefined,
        phone: text('phone') || undefined,
        trade: text('trade') || undefined,
        message: text('message') || undefined,
        source: 'landing_form',
        consentMarketing: form.get('consentMarketing') === 'on',
        ...tracking(),
      })
      setSent(true)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not send that. Try again.')
    } finally {
      setPending(false)
    }
  }

  if (sent) {
    return (
      <div className="rounded-[20px] bg-void p-7 shadow-[inset_0_0_0_0.5px_var(--line-strong)] sm:p-8">
        <span className="inline-flex size-10 items-center justify-center rounded-full bg-signal-deep text-on-accent">
          <Check className="size-5" aria-hidden />
        </span>
        <h3 className="font-display mt-5 text-2xl font-semibold tracking-[-0.03em] text-snow">You’re on the list.</h3>
        <p className="mt-3 max-w-[42ch] text-sm leading-relaxed text-fog">
          We’ll reply within one business day with a time to walk through your jobs, your receipts and where the money
          is getting stuck.
        </p>
      </div>
    )
  }

  return (
    <form
      onSubmit={submit}
      className="rounded-[20px] bg-void p-5 shadow-[inset_0_0_0_0.5px_var(--line-strong)] sm:p-7"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField id="lead-name" name="name" label="Name" placeholder="Pat Reyes" autoComplete="name" required />
        <TextField
          id="lead-email"
          name="email"
          label="Work email"
          type="email"
          placeholder="pat@company.com"
          autoComplete="email"
          required
        />
        <TextField
          id="lead-company"
          name="company"
          label="Company"
          placeholder="Reyes Landscaping"
          autoComplete="organization"
        />
        <TextField
          id="lead-phone"
          name="phone"
          label="Phone"
          type="tel"
          placeholder="(512) 555-0126"
          autoComplete="tel"
        />
      </div>

      <div className="mt-4 flex flex-col gap-1.5">
        <label htmlFor="lead-trade" className="text-sm font-medium text-chalk">
          Trade
        </label>
        <select id="lead-trade" name="trade" defaultValue="" className={fieldClass}>
          <option value="">Choose one</option>
          {TRADES.map((trade) => (
            <option key={trade} value={trade}>
              {trade}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-4 flex flex-col gap-1.5">
        <label htmlFor="lead-message" className="text-sm font-medium text-chalk">
          What is the office stuck on?
        </label>
        <textarea
          id="lead-message"
          name="message"
          rows={4}
          placeholder="Two crews, Jobber and QuickBooks, and a stack of receipts nobody has matched to a job."
          className="w-full resize-y rounded-[11px] bg-void px-3.5 py-3 text-sm leading-relaxed text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none transition-shadow placeholder:text-steel hover:shadow-[inset_0_0_0_0.5px_var(--line-bold)] focus:shadow-[inset_0_0_0_1px_var(--ring-blue)]"
        />
      </div>

      <label className="mt-4 flex items-start gap-3 text-2xs leading-relaxed text-fog">
        <input
          type="checkbox"
          name="consentMarketing"
          className="mt-0.5 size-4 shrink-0 rounded-[4px] accent-[var(--signal)]"
        />
        Send me occasional product updates. We will still reply to this request either way.
      </label>

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-[11px] bg-soft-2 px-3.5 py-2.5 text-sm leading-snug text-coral shadow-[inset_0_0_0_0.5px_var(--coral-ring)]"
        >
          {error}
        </p>
      ) : null}

      <button type="submit" disabled={pending} className="btn-bone mt-5 h-[48px] w-full px-5 text-sm disabled:opacity-60">
        {pending ? 'Sending…' : 'Request a walkthrough'}
        {pending ? null : <ArrowRight className="size-4" aria-hidden />}
      </button>
      <p className="mt-3 text-center text-2xs text-steel">
        No pitch deck. We will ask about one real job and show you where the money goes.
      </p>
    </form>
  )
}
