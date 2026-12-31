import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { Inter, Inter_Tight } from 'next/font/google'
import './globals.css'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider } from '@/components/auth/auth-provider'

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
  colorScheme: 'light dark',
  themeColor: '#ffffff',
  width: 'device-width',
  initialScale: 1,
}

const THEME_BOOTSTRAP = `try{if(localStorage.getItem('jobos-theme')==='dark'){var r=document.documentElement;r.classList.add('dark');r.classList.remove('light');r.style.colorScheme='dark';}}catch(e){}`

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      data-scroll-behavior="smooth"
      className={`light bg-void ${inter.variable} ${display.variable}`}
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
