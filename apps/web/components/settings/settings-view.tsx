'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Check,
  Loader2,
  Play,
  RotateCcw,
  Save,
  TriangleAlert,
} from 'lucide-react'
import {
  ApiError,
  createWriteBackBatch,
  getSettings,
  updateSettings,
  type ApiChangeOrderMode,
  type ApiOrgSettings,
  type ApiWriteBackBatchResult,
} from '@/lib/api'
import { useAuth } from '@/components/auth/auth-provider'
import { PageHeader, SectionTitle } from '@/components/page-header'
import { usd } from '@/lib/data'
import { TeamInvites } from './team-invites'
import { cn } from '@/lib/utils'

type Draft = Pick<
  ApiOrgSettings,
  'batchMode' | 'batchExecution' | 'receiptFollowUp' | 'changeOrderMode'
>

const EMPTY_DRAFT: Draft = {
  batchMode: 'manual',
  batchExecution: 'auto',
  receiptFollowUp: 'nudge_sender',
  changeOrderMode: 'manual',
}

function draftFrom(settings: ApiOrgSettings): Draft {
  return {
    batchMode: settings.batchMode,
    batchExecution: settings.batchExecution,
    receiptFollowUp: settings.receiptFollowUp,
    changeOrderMode: settings.changeOrderMode,
  }
}

function errorText(cause: unknown): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : 'Something went wrong. Try again.'
}

function SettingField({
  label,
  description,
  children,
}: {
  label: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="grid gap-3 border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_240px] sm:items-center">
      <div>
        <div className="text-sm font-medium text-snow">{label}</div>
        <p className="mt-1 text-xs leading-relaxed text-fog">{description}</p>
      </div>
      <div className="sm:justify-self-end">{children}</div>
    </div>
  )
}

const selectClass =
  'focus-ring h-[38px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none disabled:cursor-not-allowed disabled:text-steel sm:w-[240px]'

export function SettingsView() {
  const { user } = useAuth()
  const canEdit = user?.role === 'owner'
  const [settings, setSettings] = useState<ApiOrgSettings | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchResult, setBatchResult] = useState<ApiWriteBackBatchResult | null>(
    null,
  )
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await getSettings()
      setSettings(next)
      setDraft(draftFrom(next))
      setSavedAt(next.updatedAt)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const dirty = useMemo(
    () =>
      settings
        ? (Object.keys(draft) as (keyof Draft)[]).some(
            (key) => draft[key] !== settings[key],
          )
        : false,
    [draft, settings],
  )

  async function save() {
    if (!canEdit || !dirty || saving) return
    setSaving(true)
    setError(null)
    try {
      const next = await updateSettings(draft)
      setSettings(next)
      setDraft(draftFrom(next))
      setSavedAt(next.updatedAt ?? new Date().toISOString())
      setBatchResult(null)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSaving(false)
    }
  }

  async function runDryRun() {
    if (
      !canEdit ||
      batchBusy ||
      settings?.batchExecution !== 'dry_run' ||
      dirty
    ) {
      return
    }
    setBatchBusy(true)
    setError(null)
    try {
      setBatchResult(await createWriteBackBatch())
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBatchBusy(false)
    }
  }

  const savedLabel = savedAt
    ? `Saved ${new Date(savedAt).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      })}`
    : 'Not saved yet'

  return (
    <div className="mx-auto max-w-[1040px] pb-16">
      <PageHeader
        eyebrow="Settings"
        info="These choices control the close-day path. A dry-run batch records exactly what would go to QuickBooks without sending anything, so the office can rehearse close day safely."
        right={
          <div className="flex items-center gap-3">
            <span className="hidden text-2xs text-steel sm:inline">
              {savedLabel}
            </span>
            <button
              type="button"
              className="btn-ghost h-[38px] px-3 text-xs"
              onClick={() => settings && setDraft(draftFrom(settings))}
              disabled={!dirty || saving}
            >
              <RotateCcw className="size-3.5" aria-hidden />
              Reset
            </button>
            <button
              type="button"
              className="btn-bone h-[38px] px-4 text-sm"
              onClick={() => void save()}
              disabled={!canEdit || !dirty || saving}
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              Save changes
            </button>
          </div>
        }
      />

      <div className="space-y-4 px-3 sm:px-5">
        {!canEdit ? (
          <div className="hair rounded-[10px] bg-soft-2 px-3 py-2.5 text-sm text-fog">
            Only the owner can change these settings. You can still review them.
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-coral/40 bg-coral/[0.07] px-3 py-2.5 text-sm text-chalk"
          >
            <span className="flex items-center gap-2">
              <TriangleAlert className="size-4 shrink-0 text-coral" aria-hidden />
              {error}
            </span>
            <button
              type="button"
              className="btn-ghost h-[32px] px-3 text-xs"
              onClick={() => void load()}
            >
              Try again
            </button>
          </div>
        ) : null}

        {loading && !settings ? (
          <div className="space-y-4" aria-hidden>
            {[0, 1, 2].map((index) => (
              <div key={index} className="surface rounded-[16px] p-5">
                <div className="h-4 w-36 rounded bg-soft-3" />
                <div className="mt-4 h-3 w-3/4 rounded bg-soft-2" />
                <div className="mt-2 h-3 w-1/2 rounded bg-soft-2" />
                <div className="mt-5 h-[38px] w-full rounded-[10px] bg-soft-2 sm:w-[240px]" />
              </div>
            ))}
          </div>
        ) : (
          <>
            <section className="surface rounded-[16px] p-4 sm:p-5">
              <SectionTitle
                info="A batch groups eligible matched costs into one QuickBooks purchase push. Dry-run marks the records as would-send, creates a batch receipt and never calls Intuit."
              >
                QuickBooks batches
              </SectionTitle>
              <p className="mb-1 text-xs leading-relaxed text-fog">
                Pick when a batch is prepared and what happens when it runs.
                Auto is the safe default: live when QuickBooks is enabled,
                otherwise a dry-run.
              </p>
              <SettingField
                label="When to prepare the batch"
                description="Manual keeps the send button in close day. Auto on close prepares the batch when a job is closed."
              >
                <select
                  className={selectClass}
                  value={draft.batchMode}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      batchMode: event.target.value as Draft['batchMode'],
                    }))
                  }
                  disabled={!canEdit || saving}
                >
                  <option value="manual">Manual — close day sends it</option>
                  <option value="auto_on_close">Auto — prepare on job close</option>
                </select>
              </SettingField>
              <SettingField
                label="How the batch runs"
                description="Dry run records the batch and its receipt without sending anything to QuickBooks. Live sends real purchases and needs QBO_LIVE_ENABLED plus write capability."
              >
                <select
                  className={selectClass}
                  value={draft.batchExecution}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      batchExecution: event.target
                        .value as Draft['batchExecution'],
                    }))
                  }
                  disabled={!canEdit || saving}
                >
                  <option value="auto">Auto — live if on, else dry run</option>
                  <option value="dry_run">Dry run — don&apos;t send</option>
                  <option value="live">Live — send purchases</option>
                </select>
              </SettingField>
              {settings?.batchExecution === 'dry_run' ? (
                <div className="mt-4 border-t border-line pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="max-w-[520px] text-xs leading-relaxed text-fog">
                      Run the current eligible costs through the batch path now.
                      Nothing leaves JobOS; the batch and its receipt are
                      recorded so close day can be checked end to end.
                    </p>
                    <button
                      type="button"
                      className="btn-ghost h-[38px] px-3 text-xs"
                      onClick={() => void runDryRun()}
                      disabled={!canEdit || batchBusy || dirty}
                      title={
                        dirty
                          ? 'Save your changes before running a batch'
                          : undefined
                      }
                    >
                      {batchBusy ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Play className="size-3.5" aria-hidden />
                      )}
                      Run dry run now
                    </button>
                  </div>
                  {batchResult ? (
                    <div className="mt-3 rounded-[10px] border border-mint/30 bg-mint/[0.06] px-3 py-2.5 text-xs text-chalk">
                      <div className="flex items-center gap-2 font-medium">
                        <Check className="size-3.5 text-mint" aria-hidden />
                        {batchResult.mode === 'dry_run'
                          ? 'Dry run complete'
                          : 'Batch complete'}
                        {batchResult.batchId ? (
                          <span className="font-mono text-2xs text-fog">
                            {batchResult.batchId}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 text-fog">
                        {batchResult.approved} approved · {batchResult.skipped}{' '}
                        skipped
                        {batchResult.batch
                          ? ` · ${usd(batchResult.batch.succeededCents / 100)} would send`
                          : ''}
                      </div>
                      {batchResult.batch?.quickBooksIds.length ? (
                        <div className="mt-1 truncate font-mono text-[10px] text-steel">
                          {batchResult.batch.quickBooksIds.join(' ')}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section className="surface rounded-[16px] p-4 sm:p-5">
              <SectionTitle info="Receipt follow-up decides what close day does with a cost that is missing a receipt. Nudge sender messages the person who sent the cost. Alert only leaves it in the queue for a person to handle.">
                Receipts
              </SectionTitle>
              <p className="mb-1 text-xs leading-relaxed text-fog">
                Choose whether missing receipts ask the sender for a photo or
                stay as an office-only alert.
              </p>
              <SettingField
                label="When a receipt is missing"
                description="Nudge sender uses the original channel and respects quiet hours. Alert only never messages anyone automatically."
              >
                <select
                  className={selectClass}
                  value={draft.receiptFollowUp}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      receiptFollowUp: event.target
                        .value as Draft['receiptFollowUp'],
                    }))
                  }
                  disabled={!canEdit || saving}
                >
                  <option value="nudge_sender">Nudge the sender</option>
                  <option value="alert_only">Alert only — no message</option>
                </select>
              </SettingField>
            </section>

            <TeamInvites />

            <section className="surface rounded-[16px] p-4 sm:p-5">
              <SectionTitle info="Change orders turn an unbilled extra into a draft the office can review. Auto draft creates the draft as soon as an unbilled extra is detected. Manual keeps it as an alert until someone drafts it. Off hides the change-order action for this org.">
                Change orders
              </SectionTitle>
              <p className="mb-1 text-xs leading-relaxed text-fog">
                Choose what happens when close day finds work that is not on the
                estimate.
              </p>
              <SettingField
                label="When an unbilled extra is found"
                description="Auto draft is fastest but still leaves the draft unapproved. Manual gives the office the final say before anything is created."
              >
                <select
                  className={selectClass}
                  value={draft.changeOrderMode}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      changeOrderMode: event.target
                        .value as ApiChangeOrderMode,
                    }))
                  }
                  disabled={!canEdit || saving}
                >
                  <option value="manual">Manual — alert, then draft</option>
                  <option value="auto_draft">Auto draft — create a draft</option>
                  <option value="off">Off — no change orders</option>
                </select>
              </SettingField>
            </section>

            <div className="flex items-center justify-between gap-3 px-1 text-2xs text-steel">
              <span className="flex items-center gap-1.5">
                <Check className="size-3.5 text-mint" aria-hidden />
                Changes apply to the next close day.
              </span>
              <span className={cn(dirty ? 'text-chalk' : 'text-steel')}>
                {dirty ? 'Unsaved changes' : 'Everything saved'}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
