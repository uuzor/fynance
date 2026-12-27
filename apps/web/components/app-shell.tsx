'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  Bell,
  Check,
  ChevronsLeft,
  ChevronsRight,
  House,
  Inbox,
  Keyboard,
  Layers,
  LogOut,
  MessagesSquare,
  Moon,
  Plug,
  Search,
  Settings2,
  Smartphone,
  Sun,
  Sunrise,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PEOPLE, type Job } from '@/lib/data'
import { useReadData } from '@/lib/read-data'
import { useAuth } from '@/lib/auth-context'
import { cn } from '@/lib/utils'
import { useQueue, type JobLabel } from './queue-store'
import { Kbd } from './atoms'
import { ThemeToggle } from './theme-toggle'
import { toggleTheme, useTheme } from '@/lib/theme'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type CountKey = 'queue' | 'alerts' | 'inbox' | 'close' | 'workers' | 'none'

interface NavItem {
  href: string
  label: string
  Icon: LucideIcon
  count?: CountKey
}

const APP_HOME = '/app'

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Daily',
    items: [
      { href: APP_HOME, label: 'Workbench', Icon: Inbox, count: 'queue' },
      { href: '/app/today', label: 'Today', Icon: Sunrise, count: 'close' },
      { href: '/app/chats', label: 'Chats', Icon: MessagesSquare, count: 'inbox' },
    ],
  },
  {
    label: 'Jobs',
    items: [
      { href: '/app/jobs', label: 'Jobs', Icon: Layers },
      { href: '/app/workers', label: 'Workers', Icon: Users, count: 'workers' },
    ],
  },
]

const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items)

const SECONDARY_NAV: NavItem[] = [
  { href: '/app/notifications', label: 'Notifications', Icon: Bell, count: 'alerts' },
  { href: '/app/connections', label: 'Connections', Icon: Plug },
  { href: '/app/settings', label: 'Settings', Icon: Settings2 },
  { href: '/app/owner', label: 'Owner view', Icon: Smartphone },
]

const BOTTOM_NAV: NavItem[] = [
  { href: APP_HOME, label: 'Workbench', Icon: Inbox, count: 'queue' },
  { href: '/app/today', label: 'Today', Icon: Sunrise, count: 'close' },
  { href: '/app/chats', label: 'Chats', Icon: MessagesSquare, count: 'inbox' },
  { href: '/app/jobs', label: 'Jobs', Icon: Layers },
]

const PALETTE_VIEWS: { href: string; label: string }[] = [
  ...ALL_NAV.map((n) => ({ href: n.href, label: n.label })),
  ...SECONDARY_NAV.map((n) => ({ href: n.href, label: n.label })),
  { href: '/app/today?tab=close-day', label: 'Close the day' },
  { href: '/app/today?tab=close-month', label: 'Close month' },
]

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['J', 'K'], label: 'Move through the queue' },
  { keys: ['↵'], label: 'Confirm to the selected job' },
  { keys: ['1', '9'], label: 'Pick a suggested job' },
  { keys: ['R'], label: 'Reassign to another job' },
  { keys: ['S'], label: 'Split across jobs' },
  { keys: ['D'], label: 'Dismiss — not now' },
  { keys: ['W'], label: 'Write off — never counts again' },
  { keys: ['A'], label: 'Confirm all strong matches' },
  { keys: ['Z'], label: 'Undo the last decision' },
  { keys: ['G', 'T W N C'], label: 'Go to Today, Workers, Notifications, Close' },
  { keys: ['/'], label: 'Search jobs, crew and views' },
]

function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '??'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

function orgMark(name: string): string {
  if (name.includes('G&M')) return 'G&M'
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '??'
  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
}

function roleLabel(role: string | undefined): string {
  switch (role) {
    case 'owner':
      return 'Owner'
    case 'office':
      return 'Office'
    case 'bookkeeper':
      return 'Bookkeeper'
    case 'technician':
      return 'Technician'
    default:
      return role ?? 'Member'
  }
}

function isActive(pathname: string, href: string) {
  if (href === APP_HOME) return pathname === APP_HOME
  return pathname === href || pathname.startsWith(`${href}/`)
}

function pageTitle(pathname: string, jobs: Job[], jobLabels: Record<string, JobLabel> = {}) {
  const route = pathname.startsWith(APP_HOME) ? pathname.slice(APP_HOME.length) || '/' : pathname
  if (route === '/') return 'Workbench'
  if (route.startsWith('/today')) return 'Today'
  if (route.startsWith('/jobs/')) {
    const ref = decodeURIComponent(route.split('/')[2] ?? '')
    const job = jobs.find((entry) => entry.id === ref || entry.uuid === ref || entry.reference === ref)
    if (!job) return 'Job dossier'
    const label = jobLabels[job.id]
    return `${label?.reference ?? job.reference ?? job.id} · ${label?.displayName ?? label?.label ?? job.name}`
  }
  if (route.startsWith('/jobs')) return 'Jobs'
  if (route.startsWith('/chats')) return 'Chats'
  if (route.startsWith('/notifications')) return 'Notifications'
  if (route.startsWith('/workers')) return 'Workers'
  if (route.startsWith('/connections')) return 'Connections'
  if (route.startsWith('/settings')) return 'Settings'
  if (route.startsWith('/owner')) return 'Owner view'
  return 'JobOS'
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { openCount, atRisk, notificationsOpen, state } = useQueue()
  const { jobs, threads, workers } = useReadData()
  const { session } = useAuth()
  const activeOrgName = session?.activeOrg.name ?? 'G&M Outdoor'
  const [expanded, setExpanded] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1536) setExpanded(true)
  }, [])

  useEffect(() => {
    setPaletteOpen(false)
  }, [pathname])

  const counts: Record<CountKey, number | undefined> = useMemo(
    () => ({
      queue: openCount,
      alerts: notificationsOpen,
      inbox: threads.filter((t) => t.status === 'needs_reply' || t.status === 'quarantine').length,
      close: (atRisk > 0 ? 1 : 0) + (state.batchSentAt ? 0 : 1),
      workers: workers.filter((w) => w.status === 'invited' || w.status === 'opened').length,
      none: undefined,
    }),
    [openCount, notificationsOpen, atRisk, state.batchSentAt, threads, workers],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      } else if (e.key === '/' && !typing && !paletteOpen) {
        e.preventDefault()
        setPaletteOpen(true)
      } else if (e.key === '?' && !typing && !paletteOpen) {
        e.preventDefault()
        setShortcutsOpen(true)
      } else if (e.key === 'Escape') {
        setPaletteOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [paletteOpen])

  const isOwnerRoute = pathname.startsWith('/owner')

  return (
    <div className="flex h-dvh overflow-hidden bg-void">
      {/* Desktop rail */}
      <aside
        className={cn(
          'hair-r relative z-20 hidden shrink-0 flex-col bg-void transition-[width] duration-200 md:flex',
          expanded ? 'w-[252px]' : 'w-[80px]',
        )}
      >
        <div className="flex h-[64px] shrink-0 items-center gap-3 px-3">
          <Link
            href={APP_HOME}
            className="focus-ring flex min-w-0 items-center gap-3 rounded-[12px] p-1.5"
            aria-label="JobOS workbench"
          >
            <span className="num flex size-[40px] shrink-0 items-center justify-center rounded-[11px] bg-bone text-2xs font-semibold tracking-[-0.02em] text-ink">
              {orgMark(activeOrgName)}
            </span>
            {expanded ? (
              <span className="min-w-0 text-left leading-tight">
                <span className="block truncate text-base font-medium tracking-[-0.02em] text-snow">JobOS</span>
                <span className="block truncate text-2xs text-steel">Money inbox</span>
              </span>
            ) : null}
          </Link>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Views">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className={cn(
              'focus-ring hair mb-4 flex h-[44px] w-full items-center gap-3 rounded-[12px] px-3 text-sm text-fog transition-colors hover:bg-soft hover:text-snow',
              expanded ? '' : 'justify-center px-0',
            )}
            aria-label="Search jobs, crew and views"
          >
            <Search className="size-[20px] shrink-0" aria-hidden />
            {expanded ? (
              <>
                <span className="flex-1 truncate text-left">Search</span>
                <Kbd>⌘K</Kbd>
              </>
            ) : null}
          </button>

          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="mb-4">
              {expanded ? (
                <div className="eyebrow px-3 pt-2 pb-2 text-steel">{group.label}</div>
              ) : (
                <div className="hair-t mx-2 my-2.5" />
              )}
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = isActive(pathname, item.href)
                  const count = item.count ? counts[item.count] : undefined
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        title={expanded ? undefined : item.label}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'focus-ring group relative flex h-[48px] items-center gap-3 rounded-[12px] text-base tracking-[-0.015em] transition-colors',
                          expanded ? 'px-3' : 'justify-center px-0',
                          active ? 'bg-soft-3 text-snow' : 'text-fog hover:bg-soft hover:text-snow',
                        )}
                      >
                        {active ? (
                          <span aria-hidden className="absolute top-1/2 left-0 h-5 w-[3px] -translate-y-1/2 rounded-r bg-signal" />
                        ) : null}
                        <item.Icon className={cn('size-[20px] shrink-0', active ? 'text-snow' : 'text-fog')} strokeWidth={1.7} aria-hidden />
                        {expanded ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : null}
                        {count ? (
                          <span
                            className={cn(
                              'num inline-flex h-[22px] min-w-[26px] items-center justify-center rounded-[7px] px-1.5 text-2xs leading-none',
                              expanded ? '' : 'absolute top-0.5 right-0.5 h-[20px] min-w-[20px]',
                              active ? 'bg-soft-4 text-snow' : 'bg-soft text-chalk',
                            )}
                          >
                            {count}
                          </span>
                        ) : null}
                        {!expanded && count ? <span className="sr-only">{count} open</span> : null}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="hair-t px-3 py-3">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="focus-ring btn-quiet w-full justify-center gap-2 text-sm text-fog"
            aria-label={expanded ? 'Collapse navigation' : 'Expand navigation'}
          >
            {expanded ? <ChevronsLeft className="size-4" aria-hidden /> : <ChevronsRight className="size-4" aria-hidden />}
            {expanded ? 'Collapse' : null}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          title={pageTitle(pathname, jobs, state.jobLabels)}
          notificationsOpen={notificationsOpen}
          isOwnerRoute={isOwnerRoute}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenPalette={() => setPaletteOpen(true)}
        />

        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>

        <BottomNav pathname={pathname} counts={counts} />
      </div>

      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />

      {paletteOpen ? <CommandPalette onClose={() => setPaletteOpen(false)} /> : null}

      <ToastHost />
    </div>
  )
}

function TopBar({
  title,
  notificationsOpen,
  isOwnerRoute,
  onOpenShortcuts,
  onOpenPalette,
}: {
  title: string
  notificationsOpen: number
  isOwnerRoute: boolean
  onOpenShortcuts: () => void
  onOpenPalette: () => void
}) {
  const router = useRouter()
  const pathname = usePathname()
  const theme = useTheme()
  const { session, logout, switchOrg, isMock } = useAuth()
  const [switchingOrg, setSwitchingOrg] = useState<string | null>(null)
  const [orgError, setOrgError] = useState<string | null>(null)
  const notificationsActive = pathname.startsWith('/app/notifications')
  const userName = session?.user.name ?? PEOPLE.office.name
  const activeOrg = session?.activeOrg ?? { id: '', name: 'G&M Outdoor', role: 'office' as const }
  const orgs = session?.orgs ?? []
  const initialsText = userInitials(userName)

  async function handleSwitchOrg(orgId: string) {
    if (switchingOrg || orgId === activeOrg.id) return
    setSwitchingOrg(orgId)
    setOrgError(null)
    try {
      const next = await switchOrg(orgId)
      window.location.assign(next.onboardingCompleted ? '/app' : '/onboarding')
    } catch (cause) {
      setOrgError(cause instanceof Error ? cause.message : 'Could not switch organization.')
      setSwitchingOrg(null)
    }
  }

  async function handleLogout() {
    try {
      await logout()
    } catch {
      // The local session is cleared even if the API is unreachable.
    } finally {
      router.replace('/login')
      router.refresh()
    }
  }

  return (
    <header className="hair-b relative z-30 flex h-[46px] shrink-0 items-center justify-between gap-2 bg-void px-3 md:h-[56px] md:px-5">
      <h1 className="min-w-0 truncate text-base font-medium tracking-[-0.02em] text-snow md:text-lg">
        {title}
      </h1>

      <div className="flex shrink-0 items-center gap-0.5 md:gap-1">
        <button
          type="button"
          onClick={onOpenPalette}
          className="focus-ring hidden size-[40px] items-center justify-center rounded-[11px] text-chalk transition-colors hover:bg-soft-3 sm:inline-flex"
          aria-label="Search jobs, crew and views"
        >
          <Search className="size-[19px]" aria-hidden />
        </button>

        <ThemeToggle />

        <Link
          href="/app/notifications"
          aria-label={`Notifications, ${notificationsOpen} open`}
          aria-current={notificationsActive ? 'page' : undefined}
          className={cn(
            'focus-ring relative inline-flex size-[38px] items-center justify-center rounded-[11px] transition-colors hover:bg-soft-3 md:size-[40px]',
            notificationsActive ? 'bg-soft-3 text-snow' : 'text-chalk',
          )}
        >
          <Bell className="size-[19px]" strokeWidth={1.8} aria-hidden />
          {notificationsOpen > 0 ? (
            <span className="num absolute top-[2px] right-[1px] inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-arc px-1 text-2xs leading-none font-semibold text-on-accent">
              {notificationsOpen}
            </span>
          ) : null}
        </Link>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={`Account menu for ${userName}`}
                className="focus-ring ml-0.5 inline-flex size-[38px] items-center justify-center rounded-full bg-soft-3 text-xs text-chalk transition-colors hover:bg-soft-4"
              />
            }
          >
            {initialsText}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[292px]">
            <div className="flex items-center gap-3 px-3 py-3">
              <span className="num flex size-[40px] shrink-0 items-center justify-center rounded-full bg-soft-3 text-xs text-chalk">
                {initialsText}
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm text-snow">{userName}</span>
                <span className="block truncate text-2xs text-fog">
                  {activeOrg.name} · {roleLabel(activeOrg.role)}
                </span>
              </span>
            </div>
            {orgs.length > 1 ? (
              <>
                <DropdownMenuSeparator />
                <div className="px-3 py-2">
                  <p className="eyebrow px-0.5 pb-1.5 text-steel">Organization</p>
                  <div className="grid gap-0.5">
                    {orgs.map((org) => (
                      <button
                        key={org.id}
                        type="button"
                        disabled={Boolean(switchingOrg)}
                        onClick={() => void handleSwitchOrg(org.id)}
                        className={cn(
                          'focus-ring flex items-center gap-2 rounded-[8px] px-2 py-2 text-left text-sm transition-colors disabled:opacity-60',
                          org.id === activeOrg.id
                            ? 'bg-soft-3 text-snow'
                            : 'text-fog hover:bg-soft hover:text-snow',
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{org.name}</span>
                        <span className="shrink-0 text-2xs text-steel">{roleLabel(org.role)}</span>
                        {org.id === activeOrg.id ? (
                          <Check className="size-3.5 shrink-0 text-mint" aria-hidden />
                        ) : null}
                      </button>
                    ))}
                  </div>
                  {orgError ? (
                    <p role="alert" className="px-2 pt-1 text-2xs text-coral">
                      {orgError}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem className="gap-3 px-3 py-2.5 text-sm" onClick={() => router.push('/app/workers')}>
                <Users className="size-4 text-fog" aria-hidden />
                Workers
              </DropdownMenuItem>
              <DropdownMenuItem className="gap-3 px-3 py-2.5 text-sm" onClick={() => router.push('/app/connections')}>
                <Plug className="size-4 text-fog" aria-hidden />
                Connections
              </DropdownMenuItem>
              <DropdownMenuItem className="gap-3 px-3 py-2.5 text-sm" onClick={() => router.push('/app/settings')}>
                <Settings2 className="size-4 text-fog" aria-hidden />
                Settings
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-3 px-3 py-2.5 text-sm"
                onClick={() => router.push(isOwnerRoute ? APP_HOME : '/app/owner')}
              >
                <Smartphone className="size-4 text-fog" aria-hidden />
                {isOwnerRoute ? 'Office view' : 'Owner view'}
              </DropdownMenuItem>
              <DropdownMenuItem className="gap-3 px-3 py-2.5 text-sm" onClick={() => router.push('/')}>
                <House className="size-4 text-fog" aria-hidden />
                About JobOS
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="gap-3 px-3 py-2.5 text-sm" onClick={toggleTheme}>
              {theme === 'light' ? (
                <Moon className="size-4 text-fog" aria-hidden />
              ) : (
                <Sun className="size-4 text-fog" aria-hidden />
              )}
              {theme === 'light' ? 'Dark theme' : 'Daylight theme'}
            </DropdownMenuItem>
            <DropdownMenuItem className="gap-3 px-3 py-2.5 text-sm" onClick={onOpenShortcuts}>
              <Keyboard className="size-5 text-fog" aria-hidden />
              Keyboard shortcuts
              <span className="ml-auto flex items-center gap-0.5">
                <Kbd>?</Kbd>
              </span>
            </DropdownMenuItem>
            {!isMock ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="gap-3 px-3 py-2.5 text-sm"
                  onClick={() => void handleLogout()}
                >
                  <LogOut className="size-4 text-fog" aria-hidden />
                  Sign out
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}

function BottomNav({ pathname, counts }: { pathname: string; counts: Record<CountKey, number | undefined> }) {
  return (
    <nav
      aria-label="Primary"
      className="hair-t shrink-0 bg-void pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="grid grid-cols-4">
        {BOTTOM_NAV.map((item) => {
          const active = isActive(pathname, item.href)
          const count = item.count ? counts[item.count] : undefined
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'focus-ring relative flex h-[52px] flex-col items-center justify-center gap-0.5 transition-colors',
                  active ? 'text-snow' : 'text-steel active:text-chalk',
                )}
              >
                {active ? (
                  <span aria-hidden className="absolute top-0 left-1/2 h-[2px] w-8 -translate-x-1/2 rounded-b bg-signal" />
                ) : null}
                <span className="relative">
                  <item.Icon className="size-[20px]" strokeWidth={active ? 2 : 1.7} aria-hidden />
                  {count ? (
                    <span className="num absolute -top-1.5 -right-3 inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-soft-4 px-1 text-2xs leading-none text-snow">
                      {count}
                    </span>
                  ) : null}
                </span>
                <span className="text-xs leading-none tracking-[-0.01em]">{item.label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden bg-popover p-0 sm:max-w-[520px]">
        <DialogHeader className="hair-b gap-1 px-5 py-4">
          <DialogTitle className="text-lg font-medium text-snow">Keyboard shortcuts</DialogTitle>
          <DialogDescription className="text-sm">Work the queue without the mouse.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-0.5 px-4 py-3">
          {SHORTCUTS.map((s) => (
            <li key={s.label} className="flex items-center justify-between gap-4 rounded-[10px] px-2 py-2">
              <span className="text-sm text-chalk">{s.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                {s.keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}

interface PaletteEntry {
  group: string
  label: string
  hint?: string
  href: string
}

function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const { jobs: readJobs, workers: readWorkers } = useReadData()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const entries = useMemo<PaletteEntry[]>(() => {
    const nav: PaletteEntry[] = PALETTE_VIEWS.map((n) => ({ group: 'Views', label: n.label, href: n.href }))
    const jobs: PaletteEntry[] = readJobs.map((j) => ({
      group: 'Jobs',
      label: `${j.reference || j.id} · ${j.name}`,
      hint: `${j.customer} · ${j.address} · ${j.id}`,
      href: `/app/jobs/${j.uuid}`,
    }))
    const crew: PaletteEntry[] = readWorkers.map((w) => ({
      group: 'Crew',
      label: w.name,
      hint: `${w.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} · ${w.statusLabel}`,
      href: '/app/workers',
    }))
    return [...nav, ...jobs, ...crew]
  }, [readJobs, readWorkers])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return entries.slice(0, 9)
    return entries
      .filter((e) => `${e.label} ${e.hint ?? ''} ${e.group}`.toLowerCase().includes(q))
      .slice(0, 9)
  }, [entries, query])

  const go = useCallback(
    (entry: PaletteEntry | undefined) => {
      if (!entry) return
      onClose()
      router.push(entry.href)
    },
    [onClose, router],
  )

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <button type="button" className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={onClose} aria-label="Close search" />
      <div className="surface-raised enter-up relative w-full max-w-[680px] overflow-hidden rounded-[18px] bg-graphite">
        <div className="hair-b flex h-[56px] items-center gap-2.5 px-4">
          <Search className="size-4 text-steel" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((i) => Math.min(i + 1, filtered.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((i) => Math.max(i - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                go(filtered[active])
              }
            }}
            placeholder="Jump to a job, a worker, a view…"
            className="h-full flex-1 bg-transparent text-base text-snow placeholder:text-steel focus:outline-none"
            aria-label="Search jobs, crew and views"
          />
          <Kbd>esc</Kbd>
        </div>
        <ul className="max-h-[460px] overflow-y-auto p-2" role="listbox" aria-label="Results">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-base text-fog">Nothing matches “{query}”.</li>
          ) : (
            filtered.map((entry, i) => (
              <li key={`${entry.group}-${entry.label}`} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(entry)}
                  className={cn(
                    'flex w-full items-center gap-4 rounded-[12px] px-3 py-2.5 text-left transition-colors',
                    i === active ? 'bg-soft-3' : 'bg-transparent',
                  )}
                >
                  <span className="eyebrow w-[52px] shrink-0 text-steel">{entry.group}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base text-snow">{entry.label}</span>
                    {entry.hint ? <span className="block truncate text-2xs text-fog">{entry.hint}</span> : null}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  )
}

function ToastHost() {
  const { toast, undo, clearToast } = useQueue()
  if (!toast) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[76px] z-[70] flex justify-center px-4 md:bottom-6">
      <div
        role="status"
        aria-live="polite"
        className="surface-raised enter-up pointer-events-auto flex max-w-full items-center gap-3 rounded-[16px] bg-graphite py-2.5 pr-2.5 pl-5"
      >
        <span className="min-w-0 text-sm text-snow">{toast.text}</span>
        {toast.undoable ? (
          <button
            type="button"
            onClick={() => {
              undo()
              clearToast()
            }}
            className="focus-ring btn-quiet h-[36px] shrink-0 px-2 text-xs text-arc"
          >
            Undo <Kbd>Z</Kbd>
          </button>
        ) : null}
        <button
          type="button"
          onClick={clearToast}
          className="focus-ring inline-flex size-[34px] shrink-0 items-center justify-center rounded-[10px] text-fog hover:bg-soft hover:text-snow"
          aria-label="Dismiss notification"
        >
          ×
        </button>
      </div>
    </div>
  )
}
