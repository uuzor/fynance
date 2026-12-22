"use client";

import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

type HealthResponse = {
  status: string;
  service: string;
  timestamp: string;
};

type State =
  | { status: "loading" }
  | { status: "ok"; data: HealthResponse }
  | { status: "error"; message: string };

export function ApiStatus() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(`${API_URL}/api/health`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const data: HealthResponse = await response.json();
        setState({ status: "ok", data });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }

    void load();
    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          API status
          {state.status === "ok" && <Badge>online</Badge>}
          {state.status === "error" && (
            <Badge variant="destructive">offline</Badge>
          )}
        </CardTitle>
        <CardDescription>
          GET <code className="font-mono">{API_URL}/api/health</code>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {state.status === "loading" && (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-64" />
          </div>
        )}
        {state.status === "ok" && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Service</dt>
            <dd className="font-mono">{state.data.service}</dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd className="font-mono">{state.data.status}</dd>
            <dt className="text-muted-foreground">Checked</dt>
            <dd className="font-mono">{state.data.timestamp}</dd>
          </dl>
        )}
        {state.status === "error" && (
          <p className="text-sm text-destructive">
            {state.message} — is the API running on port 3001?
          </p>
        )}
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={retry}
          disabled={state.status === "loading"}
        >
          Check again
        </Button>
      </CardContent>
    </Card>
  );
}
