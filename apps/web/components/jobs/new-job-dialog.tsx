'use client'

import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { ApiError, type CreateJobInput } from '@/lib/api'
import { useJobs } from '@/lib/jobs-store'
import type { Job } from '@/lib/data'
import { FormError, Spinner, TextField } from '../auth/field'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const emptyForm = {
  name: '',
  customerName: '',
  reference: '',
  line1: '',
  city: '',
  startDate: '',
  quote: '',
  material: '',
  labour: '',
}

function cents(value: string): number | null {
  if (value.trim() === '') return null
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0) return null
  return Math.round(amount * 100)
}

export function NewJobDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (job: Job) => void
}) {
  const { createJob, creating } = useJobs()
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState<string | null>(null)

  const update = (key: keyof typeof emptyForm, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (creating) return
    setError(null)
    const quote = cents(form.quote)
    if (quote === null) {
      setError('Quote total must be a number.')
      return
    }
    const material = cents(form.material)
    const labour = cents(form.labour)
    if (form.material.trim() !== '' && material === null) {
      setError('Material budget must be a number.')
      return
    }
    if (form.labour.trim() !== '' && labour === null) {
      setError('Labour budget must be a number.')
      return
    }
    const address =
      form.line1.trim() || form.city.trim()
        ? { line1: form.line1.trim() || null, city: form.city.trim() || null }
        : null
    const input: CreateJobInput = {
      name: form.name.trim(),
      customerName: form.customerName.trim(),
      reference: form.reference.trim() || null,
      status: 'scheduled',
      startAt: form.startDate ? new Date(`${form.startDate}T09:00:00`).toISOString() : null,
      quotedTotalCents: quote,
      materialBudgetCents: material,
      labourBudgetCents: labour,
      address,
    }
    try {
      const job = await createJob(input)
      onCreated(job)
      setForm(emptyForm)
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not create the job.')
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-line-strong bg-graphite sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="text-2xl font-normal tracking-[-0.025em] text-snow">
            New job
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed text-fog">
            Add the job locally. Only Jobber owns schedule changes after an import.
          </DialogDescription>
        </DialogHeader>

        <form className="mt-1 space-y-4" onSubmit={submit}>
          <TextField
            id="new-job-name"
            label="Job name"
            value={form.name}
            onChange={(event) => update('name', event.target.value)}
            placeholder="Johnson backyard install"
            required
            maxLength={200}
          />
          <TextField
            id="new-job-customer"
            label="Customer"
            value={form.customerName}
            onChange={(event) => update('customerName', event.target.value)}
            placeholder="Ann Johnson"
            required
            maxLength={200}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              id="new-job-line1"
              label="Property address"
              value={form.line1}
              onChange={(event) => update('line1', event.target.value)}
              placeholder="412 Maple St"
              maxLength={200}
            />
            <TextField
              id="new-job-city"
              label="City"
              value={form.city}
              onChange={(event) => update('city', event.target.value)}
              placeholder="Austin"
              maxLength={120}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              id="new-job-reference"
              label="Reference"
              value={form.reference}
              onChange={(event) => update('reference', event.target.value)}
              placeholder="Optional"
              maxLength={40}
            />
            <TextField
              id="new-job-start"
              label="Start date"
              type="date"
              value={form.startDate}
              onChange={(event) => update('startDate', event.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <TextField
              id="new-job-quote"
              label="Quote total"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={form.quote}
              onChange={(event) => update('quote', event.target.value)}
              placeholder="0.00"
              required
            />
            <TextField
              id="new-job-material"
              label="Material budget"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={form.material}
              onChange={(event) => update('material', event.target.value)}
              placeholder="Optional"
            />
            <TextField
              id="new-job-labour"
              label="Labour budget"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={form.labour}
              onChange={(event) => update('labour', event.target.value)}
              placeholder="Optional"
            />
          </div>

          <FormError>{error}</FormError>

          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="btn-ghost h-[40px] px-4 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="btn-bone h-[40px] gap-2 px-4 text-sm disabled:opacity-60"
            >
              {creating ? <Spinner className="size-3.5" /> : <Plus className="size-3.5" aria-hidden />}
              {creating ? 'Creating…' : 'Create job'}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
