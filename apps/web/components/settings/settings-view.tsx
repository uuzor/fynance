'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Bell,
  BellRing,
  Check,
  Copy,
  Info,
  Loader2,
  Plug,
  ReceiptText,
  RotateCcw,
  Save,
  Sparkles,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import {
  ApiError,
  DATA_SOURCE,
  getSettings,
  updateSettings,
  type AlertType,
  type OrgSettings,
  type SettingsInput,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/page-header'
import { useAuth } from '@/lib/auth-context'
import { Button } from '@/components/ui/button'

const ALERT_LABELS: Record<AlertType, { title: string; help: string }> = {
  margin_deterioration: {
    title: 'Margin deterioration',
    help: 'Material or labour past the threshold while the job is still running.',
  },
  unmatched_expense: {
    title: 'Unmatched expense',
    help: 'A cost with no job after the waiting window.',
  },
  missing_receipt: {
    title: 'Missing receipt',
    help: 'A purchase above the receipt threshold with no photo.',
  },
  unbilled_extra: {
    title: 'Unbilled extra',
    help: 'Work recorded after the quote with no approved change order.',
  },
  duplicate: {
    title: 'Duplicate',
    help: 'The same expense recorded twice.',
  },
}

const ALERT_ORDER = Object.keys(ALERT_LABELS) as AlertType[]

type Draft = SettingsInput

function stripMeta(settings: OrgSettings): Draft {
  const { updatedBy: _updatedBy, updatedAt: _updatedAt, ...rest } = settings
  return rest
}

function dollars(cents: number): string {
  return (cents / 100).toFixed(2)
}

function buildPayload(draft: Draft, receiptDollars: string): SettingsInput {
  return {
    ...draft,
    receiptRequiredAboveCents: Math.max(0, Math.round(Number(receiptDollars) * 100) || 0),
  }
}

function PageSkeleton() {
  return (
    <div className="grid gap-4 px-3 sm:px-5 xl:grid-cols-2">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="surface h-[260px] animate-pulse rounded-[16px] p-6">
          <div className="h-4 w-28 rounded bg-soft-3" />
          <div className="mt-4 h-3 w-3/4 rounded bg-soft" />
          <div className="mt-10 h-8 w-full rounded bg-soft" />
          <div className="mt-3 h-8 w-2/3 rounded bg-soft" />
        </div>
      ))}
    </div>
  )
}

export function SettingsView() {
  const { session } = useAuth()
  const canEdit = DATA_SOURCE === 'mock' || session?.activeOrg.role === 'owner'
  const [saved, setSaved] = useState<OrgSettings | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [receiptDollars, setReceiptDollars] = useState('50.00')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    getSettings()
      .then((settings) => {
        if (cancelled) return
        setSaved(settings)
        setDraft(stripMeta(settings))
        setReceiptDollars(dollars(settings.receiptRequiredAboveCents))
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof ApiError ? cause.message : 'Could not load settings.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const payload = useMemo(
    () => (draft ? buildPayload(draft, receiptDollars) : null),
    [draft, receiptDollars],
  )

  const dirty = useMemo(() => {
    if (!saved || !payload) return false
    return JSON.stringify(payload) !== JSON.stringify(buildPayload(stripMeta(saved), dollars(saved.receiptRequiredAboveCents)))
  }, [saved, payload])

  const invalid = useMemo(() => {
    if (!draft) return 'Settings are still loading.'
    const numbers = [
      draft.duplicateWindowDays,
      draft.autoProposeThreshold,
      draft.askThreshold,
      draft.unmatchedAfterHours,
      draft.marginDeteriorationPct,
      draft.remindersPerDay,
    ]
    if (numbers.some((value) => !Number.isFinite(value))) {
      return 'Every number needs a value.'
    }
    if (
      !Number.isInteger(draft.duplicateWindowDays) ||
      !Number.isInteger(draft.unmatchedAfterHours) ||
      !Number.isInteger(draft.remindersPerDay)
    ) {
      return 'Days, hours and reminders must be whole numbers.'
    }
    if (
      draft.autoProposeThreshold < 0 ||
      draft.autoProposeThreshold > 1 ||
      draft.askThreshold < 0 ||
      draft.askThreshold > 1
    ) {
      return 'Matching thresholds must be between 0.00 and 1.00.'
    }
    if (draft.askThreshold > draft.autoProposeThreshold) {
      return 'The ask threshold cannot be higher than the auto-propose threshold.'
    }
    if (draft.duplicateWindowDays < 0 || draft.duplicateWindowDays > 90) {
      return 'The duplicate window must be between 0 and 90 days.'
    }
    if (draft.unmatchedAfterHours < 1 || draft.unmatchedAfterHours > 720) {
      return 'The unmatched window must be between 1 and 720 hours.'
    }
    if (draft.marginDeteriorationPct < 0 || draft.marginDeteriorationPct > 100) {
      return 'The margin warning must be between 0 and 100 percent.'
    }
    if (draft.remindersPerDay < 0 || draft.remindersPerDay > 10) {
      return 'Reminders must be between 0 and 10 a day.'
    }
    if (!Number.isFinite(Number(receiptDollars)) || Number(receiptDollars) < 0) {
      return 'Receipt threshold must be a positive dollar amount.'
    }
    if (!draft.quietHoursStart || !draft.quietHoursEnd) {
      return 'Quiet hours need a start and an end.'
    }
    if (draft.defaultChannel === 'sms' && !draft.smsEnabled) {
      return 'The default channel must stay enabled.'
    }
    if (draft.defaultChannel === 'whatsapp' && !draft.whatsappEnabled) {
      return 'The default channel must stay enabled.'
    }
    return null
  }, [draft, receiptDollars])

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev))
    setNotice(null)
    setError(null)
  }

  function toggleNotification(type: AlertType) {
    setDraft((prev) => {
      if (!prev) return prev
      const enabled = prev.notificationKinds[type] !== false
      return {
        ...prev,
        notificationKinds: { ...prev.notificationKinds, [type]: !enabled },
      }
    })
    setNotice(null)
    setError(null)
  }

  function toggleSms(checked: boolean) {
    setDraft((prev) => {
      if (!prev) return prev
      if (!checked && !prev.whatsappEnabled) return prev
      return {
        ...prev,
        smsEnabled: checked,
        defaultChannel: !checked && prev.defaultChannel === 'sms' ? 'whatsapp' : prev.defaultChannel,
      }
    })
    setNotice(null)
    setError(null)
  }

  function toggleWhatsapp(checked: boolean) {
    setDraft((prev) => {
      if (!prev) return prev
      if (!checked && !prev.smsEnabled) return prev
      return {
        ...prev,
        whatsappEnabled: checked,
        defaultChannel: !checked && prev.defaultChannel === 'whatsapp' ? 'sms' : prev.defaultChannel,
      }
    })
    setNotice(null)
    setError(null)
  }

  async function save() {
    if (!payload || !canEdit) return
    setSaving(true)
    setError(null)
    try {
      const next = await updateSettings(payload)
      setSaved(next)
      setDraft(stripMeta(next))
      setReceiptDollars(dollars(next.receiptRequiredAboveCents))
      setNotice('Saved. New captures and alerts will follow these choices.')
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not save settings.')
    } finally {
      setSaving(false)
    }
  }

  function reset() {
    if (!saved) return
    setDraft(stripMeta(saved))
    setReceiptDollars(dollars(saved.receiptRequiredAboveCents))
    setNotice(null)
    setError(null)
  }

  return (
    <div className="mx-auto max-w-[1240px] pb-28">
      <PageHeader
        eyebrow="Settings"
        info="These choices change how JobOS behaves for this org. Duplicates can wait for a person or be superseded automatically. Thresholds drive matching and alerts. Nothing here rewrites history."
        right={
          saved?.updatedAt ? (
            <span className="hair inline-flex h-[38px] items-center gap-2 rounded-[10px] px-3 text-2xs text-fog">
              <span className="size-[7px] rounded-full bg-mint" aria-hidden />
              Updated {new Date(saved.updatedAt).toLocaleString()}
            </span>
          ) : null
        }
      />

      {error ? (
        <div
          role="alert"
          className="mx-3 mb-4 flex items-start gap-2.5 rounded-[12px] border border-coral/40 bg-coral/[0.07] px-4 py-3 text-sm text-chalk sm:mx-5"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-coral" aria-hidden />
          <span>{error}</span>
        </div>
      ) : null}

      {!canEdit ? (
        <div
          role="status"
          className="mx-3 mb-4 flex items-start gap-2.5 rounded-[12px] border border-line-strong bg-soft-2 px-4 py-3 text-sm text-chalk sm:mx-5"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-fog" aria-hidden />
          <span>
            Only an organization owner can change settings. You are signed in as{' '}
            {session?.activeOrg.role ?? 'a member'}; these options are read-only.
          </span>
        </div>
      ) : null}

      {!draft ? (
        <PageSkeleton />
      ) : (
        <fieldset disabled={!canEdit} className="m-0 min-w-0 border-0 p-0">
        <div className="grid gap-4 px-3 sm:px-5 xl:grid-cols-2">
          <SectionCard
            icon={Copy}
            title="Duplicates"
            description="What happens when the same expense arrives twice."
          >
            <Row
              title="When a duplicate is detected"
              help={
                draft.duplicateMode === 'confirm'
                  ? 'The pair waits in the queue. Nothing is superseded until someone confirms or rejects it.'
                  : 'The weaker record is superseded immediately and the money is counted once.'
              }
            >
              <Segmented
                label="Duplicate mode"
                value={draft.duplicateMode}
                onChange={(value) => update('duplicateMode', value)}
                options={[
                  { value: 'confirm', label: 'Confirm first' },
                  { value: 'auto', label: 'Auto' },
                ]}
              />
            </Row>
            <Row
              title="Look-back window"
              help="Only charges this many days apart are compared."
            >
              <NumberField
                label="Duplicate look-back window in days"
                value={draft.duplicateWindowDays}
                min={0}
                max={90}
                onChange={(value) => update('duplicateWindowDays', value)}
              />
              <span className="text-sm text-fog">days</span>
            </Row>
          </SectionCard>

          <SectionCard
            icon={Sparkles}
            title="Matching"
            description="How confident JobOS must be before it suggests a job."
          >
            <Row
              title="Suggest jobs automatically"
              help="Off means every cost waits for the office to pick, even a strong match."
            >
              <Switch
                label="Suggest jobs automatically"
                checked={draft.autoProposeEnabled}
                onChange={(checked) => update('autoProposeEnabled', checked)}
              />
            </Row>
            <Row
              title="Auto-propose at"
              help="At or above this score, the job is pre-selected but still needs one tap."
            >
              <NumberField
                label="Auto-propose threshold"
                value={draft.autoProposeThreshold}
                min={0}
                max={1}
                step={0.01}
                width="w-[92px]"
                disabled={!draft.autoProposeEnabled}
                onChange={(value) => update('autoProposeThreshold', value)}
              />
            </Row>
            <Row
              title="Show suggestions from"
              help="Below this score the cost stays in the queue with no suggested job."
            >
              <NumberField
                label="Ask threshold"
                value={draft.askThreshold}
                min={0}
                max={1}
                step={0.01}
                width="w-[92px]"
                disabled={!draft.autoProposeEnabled}
                onChange={(value) => update('askThreshold', value)}
              />
            </Row>
          </SectionCard>

          <SectionCard
            icon={BellRing}
            title="Alerts and reminders"
            description="When JobOS speaks up, and how often it nudges."
          >
            <Row title="Unmatched after" help="Raise an alert when a cost has no job this long.">
              <NumberField
                label="Unmatched after hours"
                value={draft.unmatchedAfterHours}
                min={1}
                max={720}
                onChange={(value) => update('unmatchedAfterHours', value)}
              />
              <span className="text-sm text-fog">hours</span>
            </Row>
            <Row title="Receipt required above" help="Purchases above this amount need a photo.">
              <span className="text-sm text-steel">$</span>
              <NumberField
                label="Receipt threshold in dollars"
                value={Number(receiptDollars)}
                min={0}
                step={0.01}
                onChange={(value) => {
                  setReceiptDollars(Number.isFinite(value) ? value.toFixed(2) : '')
                  setNotice(null)
                  setError(null)
                }}
              />
            </Row>
            <Row title="Margin warning at" help="Material or labour spend against the estimate.">
              <NumberField
                label="Margin deterioration percent"
                value={draft.marginDeteriorationPct}
                min={0}
                max={100}
                onChange={(value) => update('marginDeteriorationPct', value)}
              />
              <span className="text-sm text-fog">%</span>
            </Row>
            <Row title="Quiet hours" help="No nudges between these times in the org timezone.">
              <div className="flex items-center gap-2">
                <TimeField
                  label="Quiet hours start"
                  value={draft.quietHoursStart}
                  onChange={(value) => update('quietHoursStart', value)}
                />
                <span className="text-sm text-steel">to</span>
                <TimeField
                  label="Quiet hours end"
                  value={draft.quietHoursEnd}
                  onChange={(value) => update('quietHoursEnd', value)}
                />
              </div>
            </Row>
            <Row title="Reminders per day" help="Zero turns repeat nudges off.">
              <NumberField
                label="Reminders per day"
                value={draft.remindersPerDay}
                min={0}
                max={10}
                onChange={(value) => update('remindersPerDay', value)}
              />
              <span className="text-sm text-fog">a day</span>
            </Row>
          </SectionCard>

          <SectionCard
            icon={Bell}
            title="Tell me about"
            description="Mute an alert type without changing how it is detected."
          >
            <div className="rounded-[12px] bg-soft-2 px-3.5">
              {ALERT_ORDER.map((type) => {
                const meta = ALERT_LABELS[type]
                const enabled = draft.notificationKinds[type] !== false
                return (
                  <div
                    key={type}
                    className="flex items-center justify-between gap-5 border-t border-line py-3 first:border-t-0"
                  >
                    <div className="min-w-0">
                      <p className="text-sm text-chalk">{meta.title}</p>
                      <p className="mt-0.5 text-2xs leading-snug text-fog">{meta.help}</p>
                    </div>
                    <Switch label={`${meta.title} notifications`} checked={enabled} onChange={() => toggleNotification(type)} />
                  </div>
                )
              })}
            </div>
          </SectionCard>

          <SectionCard
            icon={ReceiptText}
            title="Close and write-off"
            description="How costs that never found a job are treated."
          >
            <Row
              title="Costs with no job"
              help={
                draft.writeOffMode === 'write_off'
                  ? 'Keep them for the books and mark them written off. They never count against a job.'
                  : 'Hide them from the queue without changing the books.'
              }
            >
              <Segmented
                label="Write-off mode"
                value={draft.writeOffMode}
                onChange={(value) => update('writeOffMode', value)}
                options={[
                  { value: 'write_off', label: 'Write off' },
                  { value: 'ignore', label: 'Ignore' },
                ]}
              />
            </Row>
            <Row title="Require a reason" help="Someone must say why before the cost is written off.">
              <Switch
                label="Require a write-off reason"
                checked={draft.writeOffRequiresReason}
                onChange={(checked) => update('writeOffRequiresReason', checked)}
              />
            </Row>
            <Row
              title="QuickBooks batch"
              help={
                draft.batchMode === 'manual'
                  ? 'The office reviews and sends the batch when ready.'
                  : 'Closing the day sends the batch automatically.'
              }
            >
              <Segmented
                label="Batch mode"
                value={draft.batchMode}
                onChange={(value) => update('batchMode', value)}
                options={[
                  { value: 'manual', label: 'Manual' },
                  { value: 'auto_on_close', label: 'On close' },
                ]}
              />
            </Row>
          </SectionCard>

          <SectionCard
            icon={Plug}
            title="Channels"
            description="Where worker nudges and captures travel."
          >
            <Row title="Default channel" help="Used when a worker has not chosen one.">
              <Segmented
                label="Default channel"
                value={draft.defaultChannel}
                onChange={(value) => update('defaultChannel', value)}
                options={[
                  { value: 'sms', label: 'SMS', disabled: !draft.smsEnabled },
                  { value: 'whatsapp', label: 'WhatsApp', disabled: !draft.whatsappEnabled },
                ]}
              />
            </Row>
            <Row title="SMS" help="Twilio number for texts and photo capture.">
              <Switch label="SMS enabled" checked={draft.smsEnabled} onChange={toggleSms} />
            </Row>
            <Row title="WhatsApp" help="Meta number for voice notes and photos.">
              <Switch
                label="WhatsApp enabled"
                checked={draft.whatsappEnabled}
                onChange={toggleWhatsapp}
              />
            </Row>
            <p className="mt-3 flex items-start gap-2 text-2xs leading-snug text-fog">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              At least one channel stays on. Turning off the default moves the default to the other one.
            </p>
          </SectionCard>
        </div>
        </fieldset>
      )}

      <div className="sticky bottom-3 z-20 mx-3 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line-strong bg-void/90 px-4 py-3 backdrop-blur sm:mx-5">
        <div className="min-w-0 text-sm">
          {invalid ? (
            <span className="text-coral">{invalid}</span>
          ) : notice ? (
            <span className="flex items-center gap-1.5 text-mint">
              <Check className="size-3.5" aria-hidden />
              {notice}
            </span>
          ) : dirty ? (
            <span className="text-chalk">Unsaved changes</span>
          ) : (
            <span className="text-fog">All changes saved</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="lg" onClick={reset} disabled={!dirty || saving}>
            <RotateCcw className="size-4" aria-hidden />
            Reset
          </Button>
          <Button size="lg" onClick={save} disabled={!canEdit || !dirty || saving || Boolean(invalid)}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
            {saving ? 'Saving' : 'Save changes'}
          </Button>
        </div>
      </div>
    </div>
  )
}

function SectionCard({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <section className="surface rounded-[16px] p-5 sm:p-6" aria-label={title}>
      <header className="flex items-start gap-3">
        <span className="hair inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-soft-2 text-chalk">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-[450] tracking-[-0.02em] text-snow">{title}</h2>
          <p className="mt-0.5 text-sm leading-snug text-fog">{description}</p>
        </div>
      </header>
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Row({
  title,
  help,
  children,
}: {
  title: string
  help: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2.5 border-t border-line py-3.5 first:border-t-0 first:pt-1.5">
      <div className="min-w-[180px] flex-1">
        <p className="text-sm text-chalk">{title}</p>
        <p className="mt-0.5 max-w-[420px] text-2xs leading-snug text-fog">{help}</p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: T
  onChange: (value: T) => void
  options: { value: T; label: string; disabled?: boolean }[]
}) {
  return (
    <div className="hair inline-flex rounded-[10px] bg-soft-2 p-0.5" role="group" aria-label={label}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              'focus-ring h-[32px] rounded-[8px] px-3 text-sm transition-colors disabled:pointer-events-none disabled:opacity-35',
              active ? 'bg-bone text-ink' : 'text-fog hover:text-snow',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

function Switch({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'focus-ring relative inline-flex h-[24px] w-[44px] shrink-0 items-center rounded-full transition-colors',
        checked ? 'bg-mint/80' : 'bg-soft-4',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'block size-[18px] rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-[23px]' : 'translate-x-[3px]',
        )}
      />
    </button>
  )
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step,
  width = 'w-[84px]',
  disabled,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  width?: string
  disabled?: boolean
}) {
  return (
    <input
      type="number"
      aria-label={label}
      value={Number.isFinite(value) ? value : ''}
      min={min}
      max={max}
      step={step ?? 1}
      disabled={disabled}
      onChange={(event) => {
        const next = event.target.value === '' ? Number.NaN : Number(event.target.value)
        onChange(next)
      }}
      className={cn(
        'num hair h-[36px] rounded-[9px] bg-soft px-2.5 text-right text-sm text-snow outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40',
        width,
      )}
    />
  )
}

function TimeField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <input
      type="time"
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="num hair h-[36px] rounded-[9px] bg-soft px-2.5 text-sm text-snow outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50"
    />
  )
}
