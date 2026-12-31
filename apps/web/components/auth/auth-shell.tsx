import Image from 'next/image'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { BrandMark } from '@/components/brand'

export function AuthShell({
  image,
  imageAlt,
  children,
}: {
  image: string
  imageAlt: string
  children: ReactNode
}) {
  return (
    <div className="paper-sheet flex min-h-dvh flex-col bg-void">
      <header className="hair-b flex h-[56px] shrink-0 items-center justify-between gap-3 px-4 sm:px-6">
        <BrandMark subtitle="" />
        <Link href="/" className="btn-quiet h-[38px] shrink-0 gap-1.5 px-2.5 text-sm">
          <ArrowLeft className="size-4" aria-hidden />
          <span className="hidden sm:inline">Back to site</span>
          <span className="sr-only sm:hidden">Back to site</span>
        </Link>
      </header>

      <main className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col lg:grid lg:grid-cols-2">
          <div className="relative hidden overflow-hidden lg:block">
            <Image
              src={image}
              alt={imageAlt}
              fill
              sizes="50vw"
              className="object-cover"
            />
          </div>
          <div className="flex flex-1 items-center justify-center px-6 py-10 lg:[border-left:0.5px_solid_var(--line)] lg:py-16">
            <div className="w-full max-w-[380px] text-center">{children}</div>
          </div>
        </div>
      </main>
    </div>
  )
}
