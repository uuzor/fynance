import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { Inter, Inter_Tight } from 'next/font/google'
import './globals.css'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider } from '@/lib/auth-context'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
})

const display = Inter_Tight({
  subsets: ['latin'],
  weight: ['500', '600'],
  variable: '--font-display-face',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'JobOS — Every text, receipt and timesheet becomes a decision',
  description:
    'JobOS is the money inbox for the contractor’s office. Texts, receipts, purchases and timesheets land on the right job, and the office clears the day before it goes home.',
  generator: 'v0.app',
}

export const viewport: Viewport = {
  colorScheme: 'dark light',
  themeColor: '#0b0c0e',
  width: 'device-width',
  initialScale: 1,
}

const THEME_BOOTSTRAP = `try{if(localStorage.getItem('jobos-theme')==='light'){var r=document.documentElement;r.classList.add('light');r.classList.remove('dark');r.style.colorScheme='light';}}catch(e){}`

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`dark bg-void ${inter.variable} ${display.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body className="font-sans antialiased">
        <TooltipProvider delay={80}>
          <AuthProvider>{children}</AuthProvider>
        </TooltipProvider>
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
