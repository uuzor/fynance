import type { Metadata } from "next";
import { ChatsView } from "@/components/chats/chats-view";

export const metadata: Metadata = {
  title: "Chats · JobOS",
  description:
    "SMS and WhatsApp threads with parse cards under every inbound message.",
};

export default async function Page({
  params,
}: {
  params: Promise<{ threadId: string }>;
}) {
  const { threadId } = await params;
  return <ChatsView threadId={threadId} />;
}
