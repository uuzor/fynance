'use client'

import { useState, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff, Lock, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

const inputClass =
  'h-[46px] w-full rounded-[11px] bg-graphite px-3.5 text-sm text-snow shadow-[inset_0_0_0_0.5px_var(--line-strong)] outline-none transition-shadow placeholder:text-steel hover:shadow-[inset_0_0_0_0.5px_var(--line-bold)] focus:shadow-[inset_0_0_0_1px_var(--ring-blue)] aria-invalid:shadow-[inset_0_0_0_1px_var(--coral)]'

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> {
  id: string
  label: string
  hint?: string
  error?: string
  icon?: LucideIcon
  className?: string
}

export function TextField({ id, label, hint, error, icon: Icon, className, ...inputProps }: TextFieldProps) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-chalk">
        {label}
      </label>
      <div className="relative">
        {Icon ? (
          <Icon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-steel" aria-hidden />
        ) : null}
        <input
          id={id}
          className={cn(inputClass, Icon ? 'pl-10' : undefined)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...inputProps}
        />
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-2xs text-coral">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-2xs leading-relaxed text-steel">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function PasswordField({
  id,
  label,
  hint,
  error,
  className,
  ...inputProps
}: Omit<TextFieldProps, 'icon' | 'type'>) {
  const [visible, setVisible] = useState(false)
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-chalk">
        {label}
      </label>
      <div className="relative">
        <Lock className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-steel" aria-hidden />
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          className={cn(inputClass, 'pr-11 pl-10')}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...inputProps}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="focus-ring absolute top-1/2 right-1.5 inline-flex size-[34px] -translate-y-1/2 items-center justify-center rounded-[9px] text-steel transition-colors hover:bg-soft-3 hover:text-chalk"
        >
          {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-2xs text-coral">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-2xs leading-relaxed text-steel">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function FormError({ children }: { children?: React.ReactNode }) {
  if (!children) return null
  return (
    <p
      role="alert"
      className="rounded-[11px] bg-soft-2 px-3.5 py-2.5 text-sm leading-snug text-coral shadow-[inset_0_0_0_0.5px_var(--coral-ring)]"
    >
      {children}
    </p>
  )
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-4 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70', className)}
    />
  )
}
