'use client'

import { Moon, Sun } from 'lucide-react'
import { toggleTheme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

export function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme()
  const next = theme === 'light' ? 'dark' : 'light'

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={cn(
        'focus-ring inline-flex size-[38px] shrink-0 items-center justify-center rounded-[11px] text-chalk transition-colors hover:bg-soft-3 md:size-[40px]',
        className,
      )}
    >
      {theme === 'light' ? (
        <Moon className="size-[18px]" strokeWidth={1.8} aria-hidden />
      ) : (
        <Sun className="size-[18px]" strokeWidth={1.8} aria-hidden />
      )}
    </button>
  )
}
