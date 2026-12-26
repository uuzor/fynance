'use client'

import Image from 'next/image'
import { useEffect, useState } from 'react'
import { ImageOff } from 'lucide-react'
import { attachmentIdFromUrl, fetchAttachment } from '@/lib/api'
import { cn } from '@/lib/utils'

interface AttachmentImageProps {
  src: string
  alt: string
  sizes?: string
  className?: string
}

export function AttachmentImage({ src, alt, sizes = '172px', className }: AttachmentImageProps) {
  const [resolved, setResolved] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const attachmentId = attachmentIdFromUrl(src)
    if (!attachmentId) {
      setResolved(src)
      setFailed(false)
      return
    }

    const controller = new AbortController()
    let objectUrl: string | null = null
    setResolved(null)
    setFailed(false)
    fetchAttachment(attachmentId, controller.signal)
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob)
        setResolved(objectUrl)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setFailed(true)
      })

    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src])

  if (!resolved) {
    return (
      <span
        className={cn(
          'absolute inset-0 flex items-center justify-center bg-soft text-steel',
          failed ? 'text-coral' : 'animate-pulse',
          className,
        )}
        aria-label={failed ? `${alt} unavailable` : `Loading ${alt}`}
        role="img"
      >
        {failed ? <ImageOff className="size-5" aria-hidden /> : null}
      </span>
    )
  }

  return <Image src={resolved} alt={alt} fill sizes={sizes} unoptimized className={className} />
}
