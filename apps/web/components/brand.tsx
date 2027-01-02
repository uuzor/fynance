import { JobOSLogo } from '@/components/jobos-logo'

export function BrandMark({
  subtitle = 'Money inbox',
  href = '/',
  className,
}: {
  subtitle?: string
  href?: string
  className?: string
}) {
  return <JobOSLogo subtitle={subtitle} href={href} className={className} />
}
