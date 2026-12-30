'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Check, Copy, Loader2, Mail, Trash2 } from 'lucide-react'
import {
  ApiError,
  createTeamInvite,
  listTeamInvites,
  revokeTeamInvite,
  type ApiMemberRole,
  type ApiMembershipInvite,
} from '@/lib/api'
import { useAuth } from '@/components/auth/auth-provider'
import { SectionTitle } from '@/components/page-header'

function errorText(cause: unknown): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : 'Something went wrong.'
}

export function TeamInvites() {
  const { user } = useAuth()
  const canInvite = user?.role === 'owner'
  const [invites, setInvites] = useState<ApiMembershipInvite[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<ApiMemberRole>('office')
  const [acceptUrl, setAcceptUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setInvites(await listTeamInvites())
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canInvite || busy || !email.trim()) return
    setBusy('create')
    setError(null)
    setAcceptUrl(null)
    try {
      const created = await createTeamInvite({ email: email.trim(), role })
      setAcceptUrl(created.acceptUrl)
      setEmail('')
      await load()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(null)
    }
  }

  async function revoke(id: string) {
    if (!canInvite || busy) return
    setBusy(id)
    setError(null)
    try {
      await revokeTeamInvite(id)
      await load()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(null)
    }
  }

  async function copy() {
    if (!acceptUrl) return
    try {
      await navigator.clipboard.writeText(acceptUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Copy failed. Select the link and copy it manually.')
    }
  }

  return (
    <section className="surface rounded-[16px] p-4 sm:p-5">
      <SectionTitle info="An invite creates a pending membership that the invited person accepts at /accept-invite. Existing JobOS users verify their current password; new users set a name and password.">
        Team access
      </SectionTitle>
      <p className="mb-3 text-xs leading-relaxed text-fog">
        Invite an office manager or bookkeeper. Delivery is logged until an email provider is connected, so copy the link and send it yourself.
      </p>

      {canInvite ? (
        <form onSubmit={invite} className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 text-2xs text-steel">
            Email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="bookkeeper@company.com"
              className="mt-1 h-[38px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none placeholder:text-steel"
            />
          </label>
          <label className="text-2xs text-steel">
            Role
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as ApiMemberRole)}
              className={selectClass}
            >
              <option value="office">Office</option>
              <option value="bookkeeper">Bookkeeper</option>
              <option value="owner">Owner</option>
            </select>
          </label>
          <button type="submit" className="btn-bone h-[38px] px-3.5 text-xs" disabled={busy === 'create' || !email.trim()}>
            {busy === 'create' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Mail className="size-4" aria-hidden />}
            Invite
          </button>
        </form>
      ) : (
        <p className="text-xs text-fog">Only the owner can invite team members.</p>
      )}

      {acceptUrl ? (
        <div className="mt-3 rounded-[10px] bg-soft px-3 py-2.5">
          <p className="text-2xs text-mint">Invite ready. Send this single-use link:</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all text-[11px] text-chalk">{acceptUrl}</code>
            <button type="button" className="btn-ghost h-[30px] px-2 text-2xs" onClick={() => void copy()}>
              {copied ? <Check className="size-3.5 text-mint" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="mt-3 rounded-[9px] border border-coral/40 bg-coral/[0.07] px-3 py-2 text-xs text-chalk">{error}</p> : null}

      <ul className="mt-3 divide-y divide-line">
        {loading ? (
          <li className="py-2 text-xs text-fog">Loading invites…</li>
        ) : invites.length === 0 ? (
          <li className="py-2 text-xs text-steel">No invites yet.</li>
        ) : (
          invites.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="min-w-[180px] flex-1">
                <span className="block text-sm text-chalk">{row.email}</span>
                <span className="block text-2xs capitalize text-fog">{row.role} · {row.status}</span>
              </span>
              <span className="text-2xs text-steel">expires {new Date(row.expiresAt).toLocaleDateString()}</span>
              {row.status === 'pending' && canInvite ? (
                <button
                  type="button"
                  onClick={() => void revoke(row.id)}
                  disabled={busy === row.id}
                  className="btn-ghost h-[30px] px-2 text-2xs text-fog"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  Revoke
                </button>
              ) : null}
            </li>
          ))
        )}
      </ul>
    </section>
  )
}

const selectClass =
  'mt-1 h-[38px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none disabled:cursor-not-allowed disabled:text-steel'
