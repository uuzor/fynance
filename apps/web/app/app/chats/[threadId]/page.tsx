import type { Metadata } from 'next'
import { ChatsView } from '@/components/chats/chats-view'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ threadId: string }>
}): Promise<Metadata> {
  const { threadId } = await params
  return {
    title: `Chat ${threadId.slice(0, 6)} · JobOS`,
    description: 'Texts, receipt photos and parse cards from the crew.',
  }
}

export default async function Page({ params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params
  return <ChatsView threadId={threadId} />
}
