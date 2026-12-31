'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowLeft, Loader2, RefreshCw, Search, Send } from 'lucide-react'
import {
  ApiError,
  addAdminLeadNote,
  adminLead,
  adminLeads,
  updateAdminLead,
  type ApiAdminLead,
  type ApiAdminLeadDetail,
  type ApiAdminLeadList,
} from '@/lib/api'
import { cn } from '@/lib/utils'

const STATUSES = ['new', 'contacted', 'qualified', 'converted', 'lost', 'spam'] as const
const TOKEN_KEY = 'jobos.admin.token'

function errorText(cause: unknown): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : 'Something went wrong.'
}

function dateLabel(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export function AdminLeadsScreen() {
  const [token, setToken] = useState('')
  const [tokenInput, setTokenInput] = useState('')
  const [list, setList] = useState<ApiAdminLeadList | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ApiAdminLeadDetail | null>(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const saved = window.sessionStorage.getItem(TOKEN_KEY) ?? ''
    if (saved) {
      setToken(saved)
      setTokenInput(saved)
    }
  }, [])

  useEffect(() => {
    if (!token) return
    let active = true
    setLoading(true)
    setError(null)
    adminLeads(token, { q: q.trim() || undefined, status: status || undefined })
      .then((next) => {
        if (!active) return
        setList(next)
        setSelectedId((current) => current ?? next.items[0]?.id ?? null)
      })
      .catch((cause) => {
        if (active) setError(errorText(cause))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [token, q, status])

  useEffect(() => {
    if (!token || !selectedId) return
    let active = true
    adminLead(token, selectedId)
      .then((next) => {
        if (!active) return
        setDetail(next)
        setNote(next?.lead.adminNotes ?? '')
      })
      .catch((cause) => {
        if (active) setError(errorText(cause))
      })
    return () => {
      active = false
    }
  }, [token, selectedId])

  function saveToken() {
    const value = tokenInput.trim()
    if (!value) return
    window.sessionStorage.setItem(TOKEN_KEY, value)
    setToken(value)
    setSelectedId(null)
    setDetail(null)
  }

  async function saveLead(patch: { status?: string; adminNotes?: string | null }) {
    if (!token || !selectedId || saving) return
    setSaving(true)
    setError(null)
    try {
      const updated = await updateAdminLead(token, selectedId, patch)
      setDetail((prev) => (prev ? { ...prev, lead: updated } : prev))
      setList((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
            }
          : prev,
      )
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSaving(false)
    }
  }

  async function submitNote() {
    if (!token || !selectedId || !note.trim() || saving) return
    setSaving(true)
    setError(null)
    try {
      await addAdminLeadNote(token, selectedId, note.trim())
      const next = await adminLead(token, selectedId)
      setDetail(next)
      setList((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          items: prev.items.map((item) =>
            item.id === selectedId ? { ...item, adminNotes: note.trim() } : item,
          ),
        }
      })
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSaving(false)
    }
  }

  if (!token) {
    return (
      <main className="grid min-h-screen place-items-center bg-ink px-5 text-snow">
        <div className="w-full max-w-[420px]">
          <Link href="/app" className="mb-8 inline-flex items-center gap-2 text-sm text-fog hover:text-snow">
            <ArrowLeft className="size-4" aria-hidden />
            Back to JobOS
          </Link>
          <h1 className="font-display text-[30px] font-normal tracking-[-0.03em]">Lead desk</h1>
          <p className="mt-2 text-sm leading-relaxed text-fog">
            Enter the platform admin token. It is kept in this browser session only.
          </p>
          <form
            className="mt-6 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              saveToken()
            }}
          >
            <input
              type="password"
              value={tokenInput}
              onChange={(event) => setTokenInput(event.target.value)}
              placeholder="Platform admin token"
              className="h-[46px] rounded-[11px] bg-void px-3.5 text-sm text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none placeholder:text-steel focus:shadow-[inset_0_0_0_1px_var(--ring-blue)]"
            />
            <button type="submit" className="btn-bone h-[46px] text-sm">
              Open lead desk
            </button>
          </form>
        </div>
      </main>
    )
  }

  const selected: ApiAdminLead | null =
    detail?.lead ?? list?.items.find((row) => row.id === selectedId) ?? null

  return (
    <main className="min-h-screen bg-ink text-snow">
      <header className="hair-b flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
        <Link href="/app" className="inline-flex items-center gap-2 text-sm text-fog hover:text-snow">
          <ArrowLeft className="size-4" aria-hidden />
          JobOS
        </Link>
        <span className="text-2xs text-steel">/</span>
        <h1 className="text-sm font-medium text-snow">Lead desk</h1>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-2xs text-steel">{list?.total ?? 0} total</span>
          <button
            type="button"
            className="btn-ghost h-[34px] px-2.5 text-2xs"
            onClick={() => {
              window.sessionStorage.removeItem(TOKEN_KEY)
              setToken('')
              setList(null)
              setDetail(null)
            }}
          >
            Lock
          </button>
        </div>
      </header>

      <div className="grid min-h-[calc(100vh-57px)] grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px]">
        <section className="min-w-0 px-4 py-5 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-steel" aria-hidden />
              <input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="Search name, email, company, phone"
                className="h-[38px] w-full rounded-[10px] bg-soft pl-9 pr-3 text-sm text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none placeholder:text-steel focus:shadow-[inset_0_0_0_1px_var(--ring-blue)]"
              />
            </div>
            <button
              type="button"
              className="btn-ghost h-[38px] px-3 text-2xs"
              onClick={() => {
                setQ('')
                setStatus('')
                setSelectedId(null)
              }}
            >
              <RefreshCw className="size-3.5" aria-hidden />
              Reset
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setStatus('')}
              className={cn('h-[30px] rounded-full px-3 text-2xs', status === '' ? 'bg-soft-4 text-snow' : 'text-fog hover:text-snow')}
              style={{ boxShadow: '0 0 0 0.5px var(--line)' }}
            >
              All {list?.total ?? 0}
            </button>
            {STATUSES.map((row) => (
              <button
                key={row}
                type="button"
                onClick={() => setStatus(row)}
                className={cn('h-[30px] rounded-full px-3 text-2xs capitalize', status === row ? 'bg-soft-4 text-snow' : 'text-fog hover:text-snow')}
                style={{ boxShadow: '0 0 0 0.5px var(--line)' }}
              >
                {row} {list?.counts[row] ?? 0}
              </button>
            ))}
          </div>

          {error ? (
            <p className="mt-3 rounded-[10px] border border-coral/40 bg-coral/[0.07] px-3 py-2.5 text-sm text-chalk">{error}</p>
          ) : null}

          <div className="surface mt-4 overflow-hidden rounded-[14px]">
            {loading && !list ? (
              <p className="flex items-center gap-2 px-4 py-5 text-sm text-fog">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Loading leads…
              </p>
            ) : null}
            {list?.items.length === 0 ? (
              <p className="px-4 py-6 text-sm text-fog">No leads match this view.</p>
            ) : null}
            <ul>
              {list?.items.map((lead) => (
                <li key={lead.id} className="hair-b last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setSelectedId(lead.id)}
                    className={cn(
                      'flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-soft-2',
                      selectedId === lead.id ? 'bg-soft-2' : '',
                    )}
                  >
                    <span className="min-w-[180px] flex-1">
                      <span className="block text-sm text-snow">{lead.name}</span>
                      <span className="block text-2xs text-fog">{lead.email}</span>
                    </span>
                    <span className="min-w-[120px] text-2xs text-chalk">{lead.company ?? '—'}</span>
                    <span className="text-2xs capitalize text-fog">{lead.status}</span>
                    <span className="ml-auto text-2xs text-steel">{dateLabel(lead.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <aside className="hair-l min-w-0 bg-void px-4 py-5 sm:px-6">
          {!selected ? (
            <p className="text-sm text-fog">Select a lead to see the enquiry.</p>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="text-2xs uppercase tracking-[0.08em] text-steel">Lead</p>
                <h2 className="mt-1 font-display text-2xl font-normal tracking-[-0.02em] text-snow">{selected.name}</h2>
                <a href={`mailto:${selected.email}`} className="mt-1 block text-sm text-arc hover:underline">
                  {selected.email}
                </a>
                <p className="mt-1 text-sm text-fog">
                  {selected.company ?? 'No company'} {selected.phone ? `· ${selected.phone}` : ''}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-2xs">
                <div className="rounded-[9px] bg-soft px-3 py-2">
                  <p className="text-steel">Trade</p>
                  <p className="mt-0.5 text-chalk">{selected.trade ?? '—'}</p>
                </div>
                <div className="rounded-[9px] bg-soft px-3 py-2">
                  <p className="text-steel">Marketing consent</p>
                  <p className="mt-0.5 text-chalk">{selected.consentMarketing ? 'Yes' : 'No'}</p>
                </div>
                <div className="rounded-[9px] bg-soft px-3 py-2">
                  <p className="text-steel">Source</p>
                  <p className="mt-0.5 text-chalk">{selected.source}</p>
                </div>
                <div className="rounded-[9px] bg-soft px-3 py-2">
                  <p className="text-steel">Created</p>
                  <p className="mt-0.5 text-chalk">{dateLabel(selected.createdAt)}</p>
                </div>
              </div>

              {selected.message ? (
                <div className="rounded-[11px] bg-soft px-3.5 py-3">
                  <p className="text-2xs uppercase tracking-[0.08em] text-steel">What is stuck</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-chalk">{selected.message}</p>
                </div>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <label htmlFor="lead-status" className="text-2xs text-steel">
                  Status
                </label>
                <select
                  id="lead-status"
                  value={selected.status}
                  onChange={(event) => void saveLead({ status: event.target.value })}
                  disabled={saving}
                  className="h-[38px] rounded-[10px] bg-soft px-3 text-sm text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none"
                >
                  {STATUSES.map((row) => (
                    <option key={row} value={row}>
                      {row}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="lead-note" className="text-2xs text-steel">
                  Note
                </label>
                <textarea
                  id="lead-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={4}
                  className="w-full resize-y rounded-[10px] bg-soft px-3 py-2.5 text-sm text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none"
                  placeholder="Call summary, next step, owner…"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-bone h-[36px] flex-1 px-3 text-2xs"
                    onClick={() => void submitNote()}
                    disabled={saving || !note.trim()}
                  >
                    <Send className="size-3.5" aria-hidden />
                    Add note
                  </button>
                  <button
                    type="button"
                    className="btn-ghost h-[36px] px-3 text-2xs"
                    onClick={() => void saveLead({ adminNotes: note.trim() || null })}
                    disabled={saving}
                  >
                    Save
                  </button>
                </div>
              </div>

              <div>
                <p className="text-2xs uppercase tracking-[0.08em] text-steel">Timeline</p>
                <ul className="mt-2 space-y-2">
                  {detail?.events.map((event) => (
                    <li key={event.id} className="rounded-[9px] bg-soft px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-2xs capitalize text-chalk">{event.type.replaceAll('_', ' ')}</span>
                        <span className="text-2xs text-steel">{dateLabel(event.created_at)}</span>
                      </div>
                      {typeof event.detail?.note === 'string' ? (
                        <p className="mt-1 text-2xs leading-relaxed text-fog">{event.detail.note}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </aside>
      </div>
    </main>
  )
}
