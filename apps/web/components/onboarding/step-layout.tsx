import Image from 'next/image'
import type { ReactNode } from 'react'

export function SplitStep({
  image,
  imageAlt,
  children,
}: {
  image: string
  imageAlt: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-1 flex-col lg:grid lg:grid-cols-2">
      <div className="relative hidden overflow-hidden lg:block">
        <Image src={image} alt={imageAlt} fill sizes="50vw" className="object-cover" />
      </div>
      <div className="flex flex-1 items-center justify-center px-6 py-10 lg:[border-left:0.5px_solid_var(--line)] lg:py-16">
        <div className="w-full max-w-[380px] text-center">{children}</div>
      </div>
    </div>
  )
}

export function CenteredStep({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12">
      <div className={wide ? 'w-full max-w-[420px] text-center' : 'w-full max-w-[380px] text-center'}>
        {children}
      </div>
    </div>
  )
}
