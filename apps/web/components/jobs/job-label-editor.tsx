'use client'

import { useState } from 'react'
import { Loader2, Pencil } from 'lucide-react'
import type { Job } from '@/lib/data'
import { ApiError, renameJob } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useQueue } from '../queue-store'

export function JobLabelEditor({
  job,
  displayName,
  reference,
}: {
  job: Job
  displayName: string
  reference: string
}) {
  const { setJobLabel, pushToast } = useQueue()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(displayName)
  const [ref, setRef] = useState(reference)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function start() {
    setName(displayName)
    setRef(reference)
    setError(null)
    setOpen(true)
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const saved = await renameJob(job.uuid, {
        displayName: name.trim() || null,
        reference: ref.trim() || null,
      })
      setJobLabel(job.id, {
        displayName: saved.displayName,
        reference: saved.reference,
        label: saved.label,
      })
      setOpen(false)
      pushToast('Job label updated')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the label.')
    } finally {
      setSaving(false)
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={start} className="btn-quiet focus-ring mt-2 h-8 text-xs">
        <Pencil className="size-3.5" aria-hidden />
        Edit label
      </button>
    )
  }

  return (
    <form
      onSubmit={save}
      className="surface mt-3 rounded-[14px] p-4"
      aria-label="Edit job label"
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
        <label className="block">
          <span className="eyebrow text-steel">Display name</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            autoFocus
            placeholder={job.name}
            className="hair mt-1.5 h-[38px] w-full rounded-[9px] bg-soft px-3 text-sm text-snow outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>
        <label className="block">
          <span className="eyebrow text-steel">Reference</span>
          <input
            value={ref}
            onChange={(event) => setRef(event.target.value)}
            maxLength={40}
            placeholder={job.id}
            className="num hair mt-1.5 h-[38px] w-full rounded-[9px] bg-soft px-3 text-sm text-snow outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>
      </div>
      <p className="mt-2 text-2xs text-steel">
        The provider title and job number stay untouched. Clear the name to fall back to them.
      </p>
      {error ? (
        <p className="mt-2 text-xs text-coral" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="submit"
          disabled={saving}
          className={cn('btn-bone focus-ring h-[34px] px-3 text-xs', saving && 'opacity-70')}
        >
          {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          Save label
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={saving}
          className="btn-quiet focus-ring h-[34px] text-xs"
        >
          Cancel
        </button>
      </div>
    </form>
  )
}
