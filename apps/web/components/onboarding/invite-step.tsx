'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { TextField } from '@/components/auth/field'
import { listWorkers, type ApiWorker } from '@/lib/api'
import type { Invite } from '@/lib/account'

type NewInvite = Omit<Invite, 'id'>

const digitsOf = (value: string) => value.replace(/\D/g, '')

export function InviteStep({
  invites,
  jobberConnected,
  onAdd,
  onAddMany,
  onRemove,
}: {
  invites: Invite[]
  jobberConnected: boolean
  onAdd: (person: NewInvite) => void
  onAddMany: (people: NewInvite[]) => void
  onRemove: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({})
  const [workers, setWorkers] = useState<ApiWorker[]>([])

  useEffect(() => {
    if (!jobberConnected) {
      setWorkers([])
      return
    }
    let active = true
    listWorkers()
      .then((rows) => {
        if (active) setWorkers(rows.filter((worker) => Boolean(worker.phone)))
      })
      .catch(() => {
        if (active) setWorkers([])
      })
    return () => {
      active = false
    }
  }, [jobberConnected])

  const suggestions = jobberConnected
    ? workers
        .filter(
          (worker): worker is ApiWorker & { phone: string } =>
            Boolean(worker.phone) &&
            !invites.some((invite) => digitsOf(invite.phone) === digitsOf(worker.phone as string)),
        )
        .slice(0, 4)
    : []

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next: typeof errors = {}
    if (name.trim().length < 2) next.name = 'Enter a name.'
    if (digitsOf(phone).length < 7) next.phone = 'Enter a mobile number.'
    setErrors(next)
    if (next.name || next.phone) return
    if (invites.some((invite) => digitsOf(invite.phone) === digitsOf(phone))) {
      setErrors({ phone: 'That number is already on the list.' })
      return
    }
    onAdd({ name: name.trim(), phone: phone.trim(), channel: 'whatsapp' })
    setName('')
    setPhone('')
  }

  return (
    <div className="mt-6 flex flex-col gap-3 text-left">
      {suggestions.length > 0 ? (
        <section aria-label="Crew from Jobber">
          <div className="flex items-center justify-between gap-2">
            <p className="text-2xs text-steel">Crew from Jobber</p>
            <button
              type="button"
              onClick={() => onAddMany(suggestions.map(({ name, phone, channel }) => ({ name, phone, channel })))}
              className="focus-ring rounded-[6px] text-2xs text-fog transition-colors hover:text-snow"
            >
              Add all
            </button>
          </div>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {suggestions.map((person) => (
              <li key={person.id} className="hair flex items-center gap-2.5 rounded-[10px] bg-soft-2 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-chalk">{person.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    onAdd({ name: person.name, phone: person.phone, channel: person.channel })
                  }
                  aria-label={`Add ${person.name}`}
                  className="focus-ring inline-flex size-[30px] items-center justify-center rounded-[8px] text-fog transition-colors hover:bg-soft-3 hover:text-snow"
                >
                  <Plus className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-2.5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <TextField
            id="invite-name"
            label="Name"
            placeholder="Dana Ruiz"
            autoComplete="off"
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }))
            }}
            error={errors.name}
          />
          <TextField
            id="invite-phone"
            label="Mobile"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="+1 (512) 555-0142"
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value)
              if (errors.phone) setErrors((prev) => ({ ...prev, phone: undefined }))
            }}
            error={errors.phone}
          />
        </div>
        <button type="submit" className="btn-ghost h-[38px] gap-1.5 self-start px-3.5 text-sm">
          <Plus className="size-4" aria-hidden />
          Add
        </button>
      </form>

      {invites.length > 0 ? (
        <ul aria-label="Employees to invite" className="flex flex-col gap-1.5">
          {invites.map((invite) => (
            <li key={invite.id} className="hair flex items-center gap-2.5 rounded-[10px] bg-soft-2 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-snow">{invite.name}</span>
                <span className="num block truncate text-2xs text-steel">{invite.phone}</span>
              </span>
              <button
                type="button"
                onClick={() => onRemove(invite.id)}
                aria-label={`Remove ${invite.name}`}
                className="focus-ring inline-flex size-[30px] items-center justify-center rounded-[8px] text-steel transition-colors hover:bg-soft-3 hover:text-snow"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
