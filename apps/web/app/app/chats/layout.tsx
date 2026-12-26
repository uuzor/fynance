import { ThreadsProvider } from '@/components/chats/thread-store'

export default function ChatsLayout({ children }: { children: React.ReactNode }) {
  return <ThreadsProvider>{children}</ThreadsProvider>
}
