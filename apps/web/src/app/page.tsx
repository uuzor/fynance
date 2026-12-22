import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ApiStatus } from "@/components/api-status";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-3">
        <Badge variant="secondary" className="w-fit">
          Next.js + NestJS + shadcn/ui
        </Badge>
        <h1 className="text-3xl font-semibold tracking-tight">Fynance</h1>
        <p className="text-muted-foreground">
          Monorepo scaffold with a NestJS API in{" "}
          <code className="font-mono text-sm">apps/api</code> and a Next.js App
          Router frontend in <code className="font-mono text-sm">apps/web</code>.
        </p>
      </header>

      <Separator />

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Web</CardTitle>
            <CardDescription>apps/web · port 3000</CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Next.js App Router, Tailwind CSS v4 and shadcn/ui components.
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>API</CardTitle>
            <CardDescription>apps/api · port 3001</CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            NestJS with a global <code className="font-mono">/api</code> prefix
            and CORS enabled for the web app.
          </CardContent>
        </Card>
      </div>

      <ApiStatus />
    </main>
  );
}
