import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { THREADS, THREAD_BY_ID } from '@/lib/data'
import { ChatsView } from '@/components/chats/chats-view'

export function generateStaticParams() {
  return THREADS.map((t) => ({ threadId: t.id }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ threadId: string }>
}): Promise<Metadata> {
  const { threadId } = await params
  const thread = THREAD_BY_ID[threadId]
  return {
    title: thread ? `${thread.name} · Chats · JobOS` : 'Chats · JobOS',
    description: thread ? `Texts, receipt photos and parse cards for ${thread.name}.` : undefined,
  }
}

export default async function Page({ params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params
  if (!THREAD_BY_ID[threadId]) notFound()
  return <ChatsView threadId={threadId} />
}
