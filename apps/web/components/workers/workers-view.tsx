'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ChevronRight, Mic, QrCode, UserPlus } from 'lucide-react'
import { WORKER_STATUS_TONE, type Worker } from '@/lib/data'
import { useReadData } from '@/lib/read-data'
import { cn } from '@/lib/utils'
import { Avatar, Eyebrow, SourceChip } from '../atoms'
import { PageHeader, SectionTitle } from '../page-header'
import { useQueue } from '../queue-store'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

const UNINVITED = [
  { name: 'Hank Morales', role: 'Install crew', phone: '+1 (512) 555-0126' },
  { name: 'Theo Park', role: 'Install crew', phone: '+1 (512) 555-0134' },
]

const TONE_CLASS: Record<'ok' | 'blue' | 'muted' | 'bad', string> = {
  ok: 'text-mint',
  blue: 'text-arc',
  muted: 'text-ash',
  bad: 'text-coral',
}

const TONE_RING: Record<'ok' | 'blue' | 'muted' | 'bad', string> = {
  ok: 'var(--mint-ring)',
  blue: 'var(--arc-ring)',
  muted: 'var(--line-strong)',
  bad: 'var(--coral-ring)',
}

function WorkerStatusChip({ worker }: { worker: Worker }) {
  const tone = WORKER_STATUS_TONE[worker.status]
  return (
    <span
      className={cn(
        'inline-flex h-[20px] items-center gap-1 rounded-[5px] px-1.5 text-2xs font-medium whitespace-nowrap',
        TONE_CLASS[tone],
      )}
      style={{ boxShadow: `0 0 0 0.5px ${TONE_RING[tone]}` }}
    >
      {worker.status === 'connected' ? <span className="size-[7px] rounded-full bg-mint" aria-hidden /> : null}
      {worker.statusLabel}
    </span>
  )
}

function minutesLabel(mins: number) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

function ProfileRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-3">
      <dt className="shrink-0 text-2xs text-steel">{label}</dt>
      <dd className="min-w-0 text-right text-sm text-chalk">{children}</dd>
    </div>
  )
}

function WorkerProfileCard({ worker, hasThread }: { worker: Worker; hasThread: boolean }) {
  const { pushToast } = useQueue()
  const { findJob } = useReadData()
  const job = worker.onJobId ? findJob(worker.onJobId) : undefined
  const canRemind = worker.status === 'invited' || worker.status === 'opened'

  return (
    <section aria-label={`${worker.name} profile`} className="surface overflow-hidden rounded-[16px]">
      <div className="flex items-start gap-3 px-4 pt-4 pb-3.5">
        <Avatar initials={worker.initials} className="size-[44px] text-xs" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-[450] tracking-[-0.02em] text-snow">{worker.name}</h2>
          <p className="num truncate text-2xs text-steel">
            {worker.role} · {worker.phone}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <SourceChip kind={worker.channel === 'whatsapp' ? 'whatsapp' : 'sms'} />
            <WorkerStatusChip worker={worker} />
          </div>
        </div>
      </div>

      {worker.openQuestion ? (
        <div className="hair-t bg-soft-2 px-4 py-3">
          <Eyebrow className="text-arc">Open question</Eyebrow>
          <p className="mt-1 text-sm leading-snug text-chalk">{worker.openQuestion.text}</p>
          <p className="num mt-1 text-2xs text-steel">asked {worker.openQuestion.askedAt}</p>
        </div>
      ) : null}

      <dl className="hair-t flex flex-col divide-y divide-line py-1">
        <ProfileRow label="On today">
          {worker.onJobId ? (
            <span className="block">
              <Link
                href={`/app/jobs/${worker.onJobId}`}
                className="focus-ring rounded-[4px] text-arc hover:underline"
              >
                {worker.onJobId} {job?.name}
              </Link>
              <span className="num mt-0.5 block text-2xs text-fog">
                since {worker.onSiteSince}
                {worker.onSiteMinutes ? ` · ${minutesLabel(worker.onSiteMinutes)} on site` : ''}
              </span>
            </span>
          ) : (
            <span className="text-fog">Not on a job today</span>
          )}
        </ProfileRow>
        <ProfileRow label="Captures today">
          <span className="num">{worker.todayCaptures}</span>
        </ProfileRow>
        <ProfileRow label="Last capture">
          <span className="text-fog">{worker.lastCapture ?? 'Nothing captured yet'}</span>
        </ProfileRow>
        <ProfileRow label="First capture">
          <span className="num text-fog">
            {worker.firstCaptureLabel ? worker.firstCaptureLabel.replace('First capture ', '') : '—'}
          </span>
        </ProfileRow>
        {worker.reminderNote ? (
          <ProfileRow label="Invite">
            <span className="text-fog">{worker.reminderNote}</span>
          </ProfileRow>
        ) : null}
      </dl>

      <div className="hair-t flex flex-wrap items-center gap-2 px-4 py-3.5">
        {worker.status === 'opted_out' ? (
          <p className="text-2xs leading-relaxed text-fog">STOP reply honoured — invite via WhatsApp instead.</p>
        ) : (
          <Link href={hasThread ? `/app/chats/${worker.id}` : '/app/chats'} className="btn-bone h-[40px] px-4 text-sm">
            <Mic className="size-3.5" aria-hidden />
            Open thread
          </Link>
        )}
        {canRemind ? (
          <button
            type="button"
            className="btn-ghost h-[40px] px-4 text-sm"
            onClick={() => pushToast(`Reminder sent to ${worker.name} — one per day, inside quiet hours.`)}
          >
            Send reminder
          </button>
        ) : null}
      </div>
    </section>
  )
}

export function WorkersView() {
  const { workers, threads } = useReadData()
  const connected = workers.filter((w) => w.status === 'connected').length
  const [selectedId, setSelectedId] = useState(workers[0]?.id ?? '')
  const selected = workers.find((w) => w.id === selectedId) ?? workers[0]
  const [inviteOpen, setInviteOpen] = useState(false)
  const [mobileProfileId, setMobileProfileId] = useState<string | null>(null)
  const mobileProfile = mobileProfileId ? workers.find((w) => w.id === mobileProfileId) : undefined
  const threadIds = new Set(threads.map((thread) => thread.id))

  return (
    <div className="mx-auto w-full max-w-[1600px] pb-10">
      <PageHeader
        eyebrow="Crew"
        info="Crew comes from Jobber — invites go out from here, never typed in twice. A message from an unknown number is quarantined, never matched by name similarity."
        right={
          <button type="button" onClick={() => setInviteOpen(true)} className="btn-bone">
            <UserPlus className="size-4" aria-hidden />
            Invite
          </button>
        }
      />

      <div className="px-3 sm:px-5">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="space-y-6">
            {/* Roster */}
            <section aria-label="Crew list">
              <SectionTitle
                right={
                  <span className="num whitespace-nowrap">
                    {connected}/{workers.length} connected
                  </span>
                }
              >
                Roster
              </SectionTitle>
              <ul className="surface overflow-hidden rounded-[16px]">
                {workers.map((w) => {
                  const isSelected = w.id === selected.id
                  return (
                    <li key={w.id} className="hair-b last:border-b-0">
                      {/* Large screens: compact, selectable row feeding the profile pane */}
                      <button
                        type="button"
                        onClick={() => setSelectedId(w.id)}
                        aria-pressed={isSelected}
                        className={cn(
                          'focus-ring relative hidden w-full items-center gap-3 px-4 py-3.5 text-left transition-colors lg:flex',
                          isSelected ? 'bg-soft' : 'hover:bg-soft-2',
                        )}
                      >
                        {isSelected ? (
                          <span aria-hidden className="absolute top-1/2 left-0 h-6 w-[3px] -translate-y-1/2 rounded-r bg-signal" />
                        ) : null}
                        <Avatar initials={w.initials} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="truncate text-base font-[450] text-snow">{w.name}</span>
                            <SourceChip kind={w.channel === 'whatsapp' ? 'whatsapp' : 'sms'} />
                            <WorkerStatusChip worker={w} />
                          </span>
                          <span className="num mt-0.5 block truncate text-2xs text-steel">
                            {w.role} · {w.phone}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-right">
                          {w.openQuestion ? (
                            <span className="text-2xs text-arc">Open question</span>
                          ) : w.onJobId ? (
                            <span className="num text-2xs text-fog">on {w.onJobId}</span>
                          ) : null}
                          <ChevronRight
                            className={cn('size-4', isSelected ? 'text-chalk' : 'text-steel')}
                            aria-hidden
                          />
                        </span>
                      </button>

                      {/* Small screens: one compact row; tapping opens the full profile sheet */}
                      <button
                        type="button"
                        onClick={() => setMobileProfileId(w.id)}
                        aria-label={`Open ${w.name} profile`}
                        className="focus-ring flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-soft-2 lg:hidden"
                      >
                        <Avatar initials={w.initials} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-base font-[450] text-snow">{w.name}</span>
                            <SourceChip kind={w.channel === 'whatsapp' ? 'whatsapp' : 'sms'} />
                          </span>
                          <span className="num block truncate text-2xs text-steel">
                            {w.role} · {w.phone}
                          </span>
                          <span className="mt-1 flex items-center gap-1.5">
                            <WorkerStatusChip worker={w} />
                            <span className="num truncate text-2xs text-fog">
                              {w.openQuestion ? (
                                <span className="text-arc">Open question</span>
                              ) : w.onJobId ? (
                                `on ${w.onJobId}`
                              ) : w.lastCapture ? (
                                w.lastCapture
                              ) : (
                                'Nothing captured yet'
                              )}
                            </span>
                          </span>
                        </span>
                        <ChevronRight className="size-4 shrink-0 text-steel" aria-hidden />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          </div>

          {/* Large screens: sticky profile pane for the selected worker */}
          <aside aria-label="Selected worker" className="hidden lg:sticky lg:top-4 lg:block">
            <SectionTitle>Profile</SectionTitle>
            {selected ? <WorkerProfileCard worker={selected} hasThread={threadIds.has(selected.id)} /> : null}
          </aside>
        </div>
      </div>

      {/* Phones: the profile and the invite flow live in sheets so the roster stays on screen */}
      <Sheet open={Boolean(mobileProfile)} onOpenChange={(open) => (!open ? setMobileProfileId(null) : undefined)}>
        <SheetContent
          side="right"
          initialFocus={false}
          className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full sm:max-w-[420px]"
        >
          {mobileProfile ? (
            <>
              <SheetHeader className="hair-b px-4 py-3">
                <Eyebrow>Profile</Eyebrow>
                <SheetTitle className="text-lg font-medium tracking-[-0.02em] text-snow">
                  {mobileProfile.name}
                </SheetTitle>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <WorkerProfileCard worker={mobileProfile} hasThread={threadIds.has(mobileProfile.id)} />
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <InviteSheet open={inviteOpen} onOpenChange={setInviteOpen} />
    </div>
  )
}

function InviteSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { pushToast } = useQueue()

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full sm:max-w-[440px]"
      >
        <SheetHeader className="hair-b gap-1 px-4 py-3.5">
          <Eyebrow>Invite</Eyebrow>
          <SheetTitle className="text-lg font-medium tracking-[-0.02em] text-snow">Invite from Jobber crew</SheetTitle>
          <SheetDescription className="text-sm leading-relaxed text-fog">
            Pick a person, choose one channel. WhatsApp opens with a pre-filled “Hi”; SMS needs a YES reply to opt in.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <ul className="space-y-2">
            {UNINVITED.map((p) => (
              <li key={p.name} className="surface flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] px-3 py-2.5">
                <span className="min-w-[160px] flex-1">
                  <span className="block truncate text-sm text-snow">{p.name}</span>
                  <span className="num block truncate text-2xs text-steel">
                    {p.role} · {p.phone}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn-ghost h-[34px] px-2.5 text-xs"
                  onClick={() => pushToast(`Invite sent to ${p.name} via WhatsApp.`)}
                >
                  WhatsApp
                </button>
                <button
                  type="button"
                  className="btn-ghost h-[34px] px-2.5 text-xs"
                  onClick={() => pushToast(`Invite sent to ${p.name} via SMS.`)}
                >
                  SMS
                </button>
              </li>
            ))}
          </ul>

          <div className="hair mt-4 flex items-center gap-3 rounded-[12px] bg-soft-2 p-3">
            <span className="hair inline-flex size-[44px] shrink-0 items-center justify-center rounded-[11px] text-chalk">
              <QrCode className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-[450] tracking-[-0.02em] text-snow">One QR for the yard</span>
              <span className="mt-0.5 block text-2xs leading-relaxed text-fog">
                Print once for the shop. Scanning opens WhatsApp ready to message.
              </span>
            </span>
            <button
              type="button"
              className="btn-ghost h-[32px] shrink-0 px-2.5 text-2xs"
              onClick={() => pushToast('Yard QR ready to print.')}
            >
              Print
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
