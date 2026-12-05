import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import type { JSX, ReactNode } from "react";

/**
 * TanStack Query, scoped to one polling fragment: a route loader cannot
 * serve a status that changes on the server after the page renders
 * (CLAUDE.md client-state rule). Each fragment gets its own client, made
 * once as it mounts and gone with it.
 *
 * `gcTime: Infinity` schedules no garbage-collection timer. The default
 * leaves a five-minute one behind on every unmount, holding a cache that
 * nothing can reach once this client goes — and in the `ui` project,
 * firing into a torn-down window (see test/dom-setup.ts).
 */
export function ScopedQueries({
  children,
}: Readonly<{ children: ReactNode }>): JSX.Element {
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
