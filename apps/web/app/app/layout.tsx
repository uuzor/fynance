import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { RequireOnboarded } from "@/components/auth/guards";
import { ThreadsProvider } from "@/components/chats/thread-store";
import { QueueProvider } from "@/components/queue-store";
import { WorkersProvider } from "@/components/workers/workers-store";
import { JobsProvider } from "@/lib/jobs-store";

export const metadata: Metadata = {
  title: "Workbench · JobOS",
  description:
    "The money inbox for the office: live feed, the item, job context.",
};

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireOnboarded>
      <JobsProvider>
        <QueueProvider>
          <ThreadsProvider>
            <WorkersProvider>
              <AppShell>{children}</AppShell>
            </WorkersProvider>
          </ThreadsProvider>
        </QueueProvider>
      </JobsProvider>
    </RequireOnboarded>
  );
}
