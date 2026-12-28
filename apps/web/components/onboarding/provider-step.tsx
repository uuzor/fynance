'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Phone } from 'lucide-react'
import { Spinner, TextField } from '@/components/auth/field'
import {
  DEFAULT_WHATSAPP_NUMBER,
  PROVIDERS,
  type IntegrationKey,
  type IntegrationRecord,
} from '@/lib/account'

export function ProviderStep({
  providerKey,
  record,
  onUpdate,
  onSkip,
  onContinue,
}: {
  providerKey: IntegrationKey
  record: IntegrationRecord | null
  onUpdate: (record: IntegrationRecord | null) => void
  onSkip: () => void
  onContinue: () => void
}) {
  const meta = PROVIDERS[providerKey]
  const connected = record?.status === 'connected'
  const [busy, setBusy] = useState(false)
  const [number, setNumber] = useState(record?.number ?? DEFAULT_WHATSAPP_NUMBER)
  const [phoneError, setPhoneError] = useState<string | undefined>(undefined)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  useEffect(() => {
    return () => {
      timers.current.forEach(clearTimeout)
    }
  }, [])

  useEffect(() => {
    if (record?.number) setNumber(record.number)
  }, [record?.number])

  function connect() {
    if (busy || connected) return
    if (providerKey === 'whatsapp' && number.replace(/\D/g, '').length < 7) {
      setPhoneError('Enter the number your crew will text.')
      return
    }
    setPhoneError(undefined)
    setBusy(true)
    timers.current.push(
      setTimeout(() => {
        setBusy(false)
        onUpdate({
          status: 'connected',
          detail: meta.connectedDetail,
          at: new Date().toISOString(),
          ...(providerKey === 'whatsapp' ? { number: number.trim() } : {}),
        })
        timers.current.push(setTimeout(onContinue, 700))
      }, 1200),
    )
  }

  return (
    <div className="mt-6 flex flex-col items-center">
      {providerKey === 'whatsapp' && !connected ? (
        <TextField
          className="mb-4 w-full text-left"
          id="onboarding-whatsapp-number"
          label="Business number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          icon={Phone}
          placeholder={DEFAULT_WHATSAPP_NUMBER}
          value={number}
          onChange={(event) => {
            setNumber(event.target.value)
            if (phoneError) setPhoneError(undefined)
          }}
          error={phoneError}
        />
      ) : null}

      {connected ? (
        <>
          <p role="status" className="mb-3 inline-flex items-center gap-1.5 text-sm text-mint">
            <Check className="size-4" strokeWidth={2.2} aria-hidden />
            {meta.name} connected
          </p>
          <button
            type="button"
            onClick={onContinue}
            className="btn-bone h-[46px] w-full max-w-[260px] px-5 text-sm font-medium"
          >
            Continue
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={connect}
            disabled={busy}
            className="btn-bone h-[46px] w-full max-w-[260px] px-5 text-sm font-medium"
          >
            {busy ? (
              <>
                <Spinner />
                Connecting…
              </>
            ) : (
              <>
                {meta.cta}
                <ArrowRight className="size-4" aria-hidden />
              </>
            )}
          </button>
          {!busy ? (
            <button type="button" onClick={onSkip} className="btn-quiet mt-2 h-[36px] px-3 text-sm text-steel">
              Skip for now
            </button>
          ) : null}
        </>
      )}
    </div>
  )
}
