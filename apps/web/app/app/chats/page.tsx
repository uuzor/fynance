import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { THREADS } from '@/lib/data'
import { ChatsView } from '@/components/chats/chats-view'

export const metadata: Metadata = {
  title: 'Chats · JobOS',
  description: 'SMS and WhatsApp threads with parse cards under every inbound message.',
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ thread?: string }>
}) {
  const { thread } = await searchParams
  if (thread && THREADS.some((t) => t.id === thread)) redirect(`/app/chats/${thread}`)
  return <ChatsView />
}
